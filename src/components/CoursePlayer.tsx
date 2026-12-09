import { useState, useEffect, useRef } from 'react';
import { PlayCircle, Lock, ChevronRight, BookOpen, ArrowLeft, X, Clock, CheckCircle, Award, AlertCircle, XCircle, Download, Calendar } from 'lucide-react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import QRCode from 'qrcode';
import { useTranslation } from 'react-i18next';
import InternalCertificateTemplate from './InternalCertificateTemplate';
import { API_BASE_URL } from '../config';
import type { Course, Quiz, User } from '../types';
import PopupNotification from './PopupNotification';
import ConfirmationModal from './ConfirmationModal';
import { DRIVE_WATCH_RATIO, driveEmbedUrl, moduleDurationSeconds } from '../utils/moduleVideo';

// Seconds as m:ss (minutes may exceed 60), for the Drive watch-time line.
const formatClock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

interface CoursePlayerProps {
    user: User;
}

interface ProgressResponse {
    completedModuleIds: (number | string)[];
    moduleProgress: Record<string, any>;
}

declare global {
    interface YTPlayer {
        getCurrentTime: () => number;
        getDuration: () => number;
        cueVideoById: (config: { videoId: string; startSeconds?: number }) => void;
        loadVideoById: (config: { videoId: string; startSeconds?: number }) => void;
        destroy: () => void;
        seekTo: (seconds: number, allowSeekAhead: boolean) => void;
        playVideo: () => void;
        getIframe: () => HTMLIFrameElement;
        setSize: (width: number, height: number) => void;
    }

    interface YTPlayerEvent {
        target: YTPlayer;
        data: number;
    }

    interface YTConfig {
        height: string;
        width: string;
        videoId: string;
        playerVars?: {
            start?: number;
            autoplay?: number;
            controls?: number;
            rel?: number;
            modestbranding?: number;
            disablekb?: number;
            fs?: number;
            iv_load_policy?: number;
        };
        events?: {
            onReady?: (event: YTPlayerEvent) => void;
            onStateChange?: (event: { data: number }) => void;
        };
    }

    interface Window {
        YT: {
            Player: new (id: string, config: YTConfig) => YTPlayer;
            PlayerState: {
                ENDED: number;
                PLAYING: number;
                PAUSED: number;
            };
        };
        onYouTubeIframeAPIReady: () => void;
    }
}

const renderFormattedDescription = (text: string) => {
    if (!text) return null;
    const bulletPattern = /^[-•]\s+/;

    type Group = { type: 'text' | 'list'; lines: string[] };
    const groups: Group[] = [];
    let forceNewGroup = false;

    text.split('\n').forEach(rawLine => {
        const line = rawLine.trim();
        if (line === '') {
            forceNewGroup = true;
            return;
        }

        const isBullet = bulletPattern.test(line);
        const groupType: Group['type'] = isBullet ? 'list' : 'text';
        const content = isBullet ? line.replace(bulletPattern, '') : line;

        const lastGroup = groups[groups.length - 1];
        if (lastGroup && lastGroup.type === groupType && !(groupType === 'text' && forceNewGroup)) {
            lastGroup.lines.push(content);
        } else {
            groups.push({ type: groupType, lines: [content] });
        }
        forceNewGroup = false;
    });

    return groups.map((group, groupIndex) => {
        if (group.type === 'list') {
            return (
                <ul key={groupIndex} className="list-disc pl-5 space-y-1.5 mb-4 last:mb-0">
                    {group.lines.map((line, lineIndex) => (
                        <li key={lineIndex}>{line}</li>
                    ))}
                </ul>
            );
        }

        return (
            <p key={groupIndex} className="mb-4 last:mb-0">
                {group.lines.join(' ')}
            </p>
        );
    });
};

const CoursePlayer = ({ user }: CoursePlayerProps) => {
    const { t } = useTranslation('coursePlayer');
    // --- State ---
    const [courses, setCourses] = useState<Course[]>([]);
    const [viewMode, setViewMode] = useState<'list' | 'overview' | 'player'>('list');
    const [activeCourse, setActiveCourse] = useState<Course | null>(null);
    const [activeModuleId, setActiveModuleId] = useState<number | undefined>(undefined);
    const [activeQuiz, setActiveQuiz] = useState<{ quiz: Quiz; moduleId?: number; type: 'PRE' | 'POST' } | undefined>(undefined);
    const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
    const [quizResults, setQuizResults] = useState<Record<number, number>>({}); // moduleId -> score (POST)
    const [preQuizResults, setPreQuizResults] = useState<Record<number, number>>({}); // moduleId -> score (PRE)
    const [assessmentScore, setAssessmentScore] = useState<number | null>(null);
    const [preAssessmentScore, setPreAssessmentScore] = useState<number | null>(null);

    const [popup, setPopup] = useState<{ type: 'success' | 'error' | 'warning', message: string, isOpen: boolean }>({ type: 'success', message: '', isOpen: false });

    const [showFeedback, setShowFeedback] = useState(false);
    const [lastScore, setLastScore] = useState<number>(0);

    const [isVideoCompleted, setIsVideoCompleted] = useState(false);
    const [loadingResults, setLoadingResults] = useState(false);
    const [courseToCancel, setCourseToCancel] = useState<Course | null>(null);
    const [isDownloading, setIsDownloading] = useState(false);
    const [certInfo, setCertInfo] = useState<{ certNo: string; serial: string; qrDataUrl: string; completionDate: Date; issuedIn?: string } | null>(null);
    const [onlineLearningHours, setOnlineLearningHours] = useState(0);

    // Player State
    const playerRef = useRef<YTPlayer | null>(null);
    // Tracks whether the current player instance has fired onReady (methods like
    // cueVideoById only become callable after that, otherwise they throw).
    const playerReadyRef = useRef(false);
    // If a cue request arrives before the player is ready, it's applied once onReady fires.
    const pendingCueRef = useRef<{ videoId: string; startSeconds: number } | null>(null);
    // Wraps the video iframe; observed so the YT player's internal canvas can be
    // explicitly resized on layout/breakpoint changes (it doesn't always repaint
    // correctly on its own when its container is resized by CSS alone).
    const videoContainerRef = useRef<HTMLDivElement | null>(null);

    const [moduleProgress, setModuleProgress] = useState<Record<number, number>>({});
    const playerInterval = useRef<ReturnType<typeof setInterval> | null>(null);

    // Fix: Use Ref to avoid stale closure in setInterval
    const quizResultsRef = useRef(quizResults);
    useEffect(() => {
        quizResultsRef.current = quizResults;
    }, [quizResults]);


    // Derived state
    const activeModule = activeCourse?.modules?.find(m => String(m.id) === String(activeModuleId));


    // User Identity for API
    const userId = user?.id || 'guest';

    // --- Fetch Courses & Progress ---
    const loadCourses = async () => {
        try {
            // 1. Fetch all courses (from MySQL API)
            const res = await fetch(`${API_BASE_URL}/api/courses`);
            const allCourses = await res.json();

            // 2. Sync Progress for each course
            const coursesWithProgress = await Promise.all(allCourses.map(async (course: Course) => {
                try {
                    const [progressRes, quizRes] = await Promise.all([
                        fetch(`${API_BASE_URL}/api/progress/${userId}/${course.id}?_t=${new Date().getTime()}`),
                        fetch(`${API_BASE_URL}/api/quiz/results/${userId}/${course.id}?_t=${new Date().getTime()}`)
                    ]);

                    if (!progressRes.ok) throw new Error('Failed to fetch progress');

                    const progressData = await progressRes.json() as ProgressResponse;
                    const completedIds = (progressData.completedModuleIds || []).filter(id => id !== null && id !== undefined);

                    // Check Assessment Status from Quiz Results
                    let isAssPassed = false;
                    let preScore: number | null = null;
                    let completedAt: string | null = null;

                    try {
                        const quizData = await quizRes.json();
                        if (Array.isArray(quizData)) {
                             // IMPORTANT: Only POST tests (Final Evaluation) count towards completion.
                             const passResult = quizData.find((r: any) => 
                                !r.moduleId && 
                                Number(r.score) >= 80 && 
                                ((r.quizType || r.quiz_type || "").toUpperCase() === 'POST' || !r.quizType)
                            );
                            
                            if (passResult) {
                                isAssPassed = true;
                                completedAt = passResult.date;
                            }

                            // Find Pre-Test score for course level
                            const preResults = quizData.filter((r: any) => !r.moduleId && (r.quizType === 'PRE' || (r as any).quiz_type === 'PRE'));
                            if (preResults.length > 0) {
                                preScore = Math.max(...preResults.map((r: any) => r.score));
                            }
                        }
                    } catch (e) {
                        console.warn("Failed to parse quiz results", e);
                    }

                    // Save module progress map to state if active course
                    if (activeCourse?.id === course.id) {
                        setModuleProgress(progressData.moduleProgress || {});
                    }

                    // Calculate progress percentage
                    const totalModules = Array.isArray(course.modules) ? course.modules.length : 0;
                    const uniqueCompletedCount = Array.isArray(course.modules) 
                        ? course.modules.filter(m => completedIds.some(id => String(id) === String(m.id))).length
                        : 0;
                    // Progress calculation
                    const hasAssessment = !!course.assessment;
                    let progress = 0;
                    
                    if (totalModules > 0) {
                        const videoProgress = (uniqueCompletedCount / totalModules) * 100;
                        
                        if (hasAssessment) {
                            if (isAssPassed) {
                                progress = 100;
                            } else {
                                progress = Math.min(90, Math.round(videoProgress * 0.9));
                            }
                        } else {
                            progress = Math.min(100, Math.round(videoProgress));
                            if (progress === 100 && !completedAt) {
                                completedAt = (progressData as any).lastAccess || null;
                            }
                        }
                    }

                    // Unlock modules based on completion
                    // Simple rule: If module N is done, N+1 is unlocked. 
                    // First module always unlocked.
                    const modules = Array.isArray(course.modules) ? course.modules.map((m, idx) => {
                        // Previous module completed?
                        const prevMod = course.modules[idx - 1];
                        // Check if previous module is in completedIds (using String)
                        const prevCompleted = prevMod && completedIds.some((id) => String(id) === String(prevMod.id));

                        const isLocked = idx === 0 ? false : (prevMod && !prevCompleted);
                        const isCompleted = completedIds.some((id) => String(id) === String(m.id));

                        return { ...m, locked: isLocked, completed: isCompleted };
                    }) : [];

                    return { ...course, progress, modules, isAssessmentPassed: isAssPassed, preScore, completedAt } as Course & { preScore: number | null, completedAt: string | null };
                } catch (err) {
                    console.error(`Error syncing progress for course ${course.id}:`, err);
                    return { ...course, progress: 0, preScore: null };
                }
            }));

            setCourses(coursesWithProgress);
            setLoadingResults(false);
        } catch (error) {
            console.error("Failed to load courses:", error);
            setLoadingResults(false);
        }
    };

    useEffect(() => {
        // Only load list if we are in list view OR if we need to sync active course
        if (viewMode === 'list' || activeCourse) {
            loadCourses();
        }
    }, [userId, activeCourse, viewMode]);

    // Fetch total online-module learning hours for the hero stat card
    useEffect(() => {
        if (!user?.email) return;
        fetch(`${API_BASE_URL}/api/learning-stats?email=${encodeURIComponent(user.email)}`)
            .then(res => res.json())
            .then(data => {
                if (!data.error) setOnlineLearningHours(data.jamOnline || 0);
            })
            .catch(err => console.error('Error fetching online learning hours:', err));
    }, [user?.email]);

    // Fetch quiz results when activeCourse changes
    useEffect(() => {
        if (!activeCourse) return;
        const fetchResults = async () => {
            setLoadingResults(true); // Start loading
            try {
                const res = await fetch(`${API_BASE_URL}/api/quiz/results/${userId}/${activeCourse.id}`);
                const results = await res.json();

                if (!Array.isArray(results)) {
                    console.error("Invalid quiz results format", results);
                    return;
                }

                // Map results to { moduleId: score }
                const postMap: Record<number, number> = {};
                const preMap: Record<number, number> = {};
                let maxAssessmentScore = 0;
                let maxPreAssessmentScore = 0;
                let hasAssessment = false;
                let hasPreAssessment = false;

                console.log("[PLAYER] FetchResults Raw:", results.length, "items");
                results.forEach((r: any) => {
                    const qType = r.quizType || 'POST';
                    if (r.moduleId) {
                        if (qType === 'POST') {
                            const existing = postMap[r.moduleId] || 0;
                            if (r.score > existing) postMap[r.moduleId] = r.score;
                        } else {
                            const existing = preMap[r.moduleId] || 0;
                            if (r.score > existing) preMap[r.moduleId] = r.score;
                        }
                    } else {
                        // This is final assessment
                        if (qType === 'POST') {
                            hasAssessment = true;
                            if (r.score > maxAssessmentScore) maxAssessmentScore = r.score;
                        } else {
                            hasPreAssessment = true;
                            if (r.score > maxPreAssessmentScore) maxPreAssessmentScore = r.score;
                        }
                    }
                });
                console.log("[PLAYER] Mapped results:", { preMap, postMap, hasPreAssessment, hasAssessment });
                setQuizResults(postMap);
                setPreQuizResults(preMap);
                
                if (hasPreAssessment) setPreAssessmentScore(maxPreAssessmentScore);
                else setPreAssessmentScore(null);

                if (hasAssessment) setAssessmentScore(maxAssessmentScore);
                else setAssessmentScore(null);

            } catch (e) {
                console.error("Failed results", e);
            } finally {
                setLoadingResults(false); // End loading
            }
        };
        fetchResults();
    }, [activeCourse, userId]);

    // --- YouTube API Logic ---
    useEffect(() => {
        if (!window.YT) {
            const tag = document.createElement('script');
            tag.src = "https://www.youtube.com/iframe_api";
            const firstScriptTag = document.getElementsByTagName('script')[0];
            firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);
        }
    }, []);

    // Initialize Player when active module changes
    useEffect(() => {
        if (!activeModule || !activeModule.videoId || viewMode !== 'player' || activeModule.videoType === 'gdrive') return;

        // NEW: PRE-TEST BLOCK (Completion required, passing not mandatory)
        if (loadingResults) return; // Wait until we know for sure if pre-test was taken

        // BLOCK: If any Quiz is active (PRE or POST), pause video and wait.
        if (activeQuiz) {
            if (playerRef.current && (playerRef.current as any).pauseVideo) {
                try { (playerRef.current as any).pauseVideo(); } catch (e) { console.warn(e); }
            }
            return;
        }

        // Module-level Pre-Test Removed


        // Reset state
        const isAlreadyCompleted = activeModule.completed || false;
        setIsVideoCompleted(isAlreadyCompleted);

        // RESUME LOGIC:
        let savedTime = 0;
        if (activeModuleId && moduleProgress[activeModuleId]) {
            savedTime = moduleProgress[activeModuleId];
        }

        if (isAlreadyCompleted && savedTime > 0) {
            savedTime = 0; // If completed, start from beginning or keep saved? Usually reset if re-watching.
        }

        // Clear previous interval
        if (playerInterval.current) {
            clearInterval(playerInterval.current);
            playerInterval.current = null;
        }

        const checkProgress = () => {
            // Safety check for ref
            if (!playerRef.current || !playerRef.current.getCurrentTime) return;

            // Safety check for activeModule availability in closure
            if (!activeModule) return;

            try {
                const ct = playerRef.current.getCurrentTime();
                const dur = playerRef.current.getDuration();

                // Mark completed only when video is truly near the end (< 1s remaining)
                if (!isAlreadyCompleted && dur > 0 && (dur - ct <= 1)) {
                    setIsVideoCompleted(true);
                    // Auto-open quiz if exists and not passed
                    // Check against REF to avoid stale closure
                    const currentResults = quizResultsRef.current;
                    if (activeModule?.quiz && !activeModule.completed && (!currentResults[activeModule.id] || currentResults[activeModule.id] < 100)) {
                        setActiveQuiz({ quiz: activeModule.quiz, moduleId: activeModule.id, type: 'POST' });
                    }
                }
            } catch (e) {
                console.error("Player Progress Check Error", e);
            }
        };

        const saveInterval = setInterval(() => {
            if (playerRef.current && playerRef.current.getCurrentTime && !isAlreadyCompleted && activeCourse?.id && activeModule?.id) {
                try {
                    const ct = playerRef.current.getCurrentTime();
                    if (ct > 0) {
                        fetch(`${API_BASE_URL}/api/progress/time`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                userId,
                                employee_id: user.employee_id,
                                courseId: activeCourse.id,
                                moduleId: activeModule.id,
                                timestamp: Math.floor(ct)
                            })
                        }).catch(() => { /* ignore error */ });
                    }
                } catch { /* ignore */ }
            }
        }, 5000);

        const initPlayer = () => {
            // Double check module validity
            if (!activeModule || !activeModule.videoId) return;

            // Check if existing player is valid and attached to DOM
            const isPlayerValid = playerRef.current &&
                typeof playerRef.current.getIframe === 'function' &&
                playerRef.current.getIframe() &&
                document.body.contains(playerRef.current.getIframe());

            if (isPlayerValid) {
                // Use cueVideoById to prevent auto-play on module change
                if (playerReadyRef.current) {
                    try {
                        playerRef.current?.cueVideoById({
                            videoId: activeModule.videoId,
                            startSeconds: savedTime
                        });
                    } catch (e) { console.error("Player Load Error", e); }
                } else {
                    // Player instance exists but hasn't fired onReady yet (cueVideoById
                    // isn't callable until then) — queue it and apply once ready.
                    pendingCueRef.current = { videoId: activeModule.videoId, startSeconds: savedTime };
                }
            } else {
                // Determine if we should destroy a stale player reference
                if (playerRef.current) {
                    try { playerRef.current.destroy(); } catch { /* ignore */ }
                }

                playerReadyRef.current = false;
                pendingCueRef.current = null;

                try {
                    playerRef.current = new window.YT.Player('youtube-player', {
                        height: '100%',
                        width: '100%',
                        videoId: activeModule.videoId,
                        playerVars: {
                            start: Math.floor(savedTime),
                            autoplay: 0,
                            controls: 1,
                            rel: 0,
                            modestbranding: 1,
                            disablekb: 0,
                            fs: 1,
                            iv_load_policy: 3
                        },
                        events: {
                            onReady: () => {
                                playerReadyRef.current = true;
                                if (pendingCueRef.current) {
                                    const cue = pendingCueRef.current;
                                    pendingCueRef.current = null;
                                    try { playerRef.current?.cueVideoById(cue); } catch (e) { console.error("Player Load Error", e); }
                                }
                            },
                            onStateChange: (event: { data: number }) => {
                                if (event.data === window.YT.PlayerState.ENDED) {
                                    setIsVideoCompleted(true);
                                    if (activeModule?.quiz && !activeModule.completed && (!quizResults[activeModule.id] || quizResults[activeModule.id] < 100)) {
                                        setActiveQuiz({ quiz: activeModule.quiz, moduleId: activeModule.id, type: 'POST' });
                                    }
                                }
                            }
                        }
                    });
                } catch (e) { console.error("YT Player Init Error", e); }
            }

            // Start Polling
            if (playerInterval.current) clearInterval(playerInterval.current);
            playerInterval.current = setInterval(checkProgress, 500);
        };

        if (window.YT && window.YT.Player) {
            initPlayer();
        } else {
            window.onYouTubeIframeAPIReady = initPlayer;
        }

        return () => {
            if (playerInterval.current) clearInterval(playerInterval.current);
            clearInterval(saveInterval);
        };
    }, [activeModuleId, activeModule, activeCourse, viewMode, quizResults, preQuizResults, activeQuiz, userId, moduleProgress]);
    // Simplified dependencies but included necessary ones for closure correctness

    // --- Google Drive videos ---
    // A Drive embed can't report playback, so a Drive module counts as watched once the learner has
    // had it open - tab visible, no quiz on top - for DRIVE_WATCH_RATIO of its duration. The watched
    // seconds are saved like a YouTube resume position, so leaving and coming back keeps the count.
    const [driveWatched, setDriveWatched] = useState(0);
    const driveWatchRef = useRef<{ moduleId: number | null; seconds: number }>({ moduleId: null, seconds: 0 });
    const moduleProgressRef = useRef(moduleProgress);
    useEffect(() => { moduleProgressRef.current = moduleProgress; }, [moduleProgress]);
    const isDriveModule = activeModule?.videoType === 'gdrive';
    const driveRequiredSeconds = isDriveModule ? Math.max(60, Math.round(moduleDurationSeconds(activeModule?.duration) * DRIVE_WATCH_RATIO)) : 0;

    useEffect(() => {
        if (!isDriveModule || !activeModule || viewMode !== 'player' || loadingResults) return;
        const moduleId = activeModule.id;
        const alreadyCompleted = !!activeModule.completed;
        if (driveWatchRef.current.moduleId !== moduleId) {
            driveWatchRef.current = { moduleId, seconds: Number(moduleProgressRef.current[moduleId]) || 0 };
        }
        setDriveWatched(driveWatchRef.current.seconds);
        setIsVideoCompleted(alreadyCompleted || driveWatchRef.current.seconds >= driveRequiredSeconds);
        if (alreadyCompleted || activeQuiz) return;

        const save = () => {
            if (!activeCourse?.id || driveWatchRef.current.seconds <= 0) return;
            fetch(`${API_BASE_URL}/api/progress/time`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userId, employee_id: user.employee_id, courseId: activeCourse.id, moduleId, timestamp: driveWatchRef.current.seconds })
            }).catch(() => { /* ignore */ });
        };
        let unsaved = 0;
        const tick = setInterval(() => {
            if (document.visibilityState !== 'visible' || driveWatchRef.current.seconds >= driveRequiredSeconds) return;
            driveWatchRef.current.seconds += 1;
            unsaved += 1;
            setDriveWatched(driveWatchRef.current.seconds);
            if (unsaved >= 10) { unsaved = 0; save(); }
            if (driveWatchRef.current.seconds >= driveRequiredSeconds) {
                save();
                setIsVideoCompleted(true);
                const results = quizResultsRef.current;
                if (activeModule.quiz && (!results[moduleId] || results[moduleId] < 100)) {
                    setActiveQuiz({ quiz: activeModule.quiz, moduleId, type: 'POST' });
                }
            }
        }, 1000);
        return () => { clearInterval(tick); if (unsaved > 0) save(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the module, not on every progress refresh
    }, [isDriveModule, activeModule?.id, activeModule?.completed, viewMode, loadingResults, activeQuiz, driveRequiredSeconds, activeCourse?.id, userId]);

    // Keep the YouTube player's internal canvas in sync with its container's actual
    // pixel size. Responsive breakpoints (e.g. switching between the stacked mobile
    // layout and the desktop side-by-side layout) resize the container purely via
    // CSS; the embedded player doesn't always repaint itself for that and can be
    // left rendering blank/black until explicitly told its new size.
    useEffect(() => {
        const container = videoContainerRef.current;
        if (!container || viewMode !== 'player') return;

        const resizeObserver = new ResizeObserver(entries => {
            const entry = entries[0];
            if (!entry) return;
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0 && playerRef.current?.setSize) {
                try { playerRef.current.setSize(width, height); } catch { /* ignore */ }
            }
        });
        resizeObserver.observe(container);

        return () => resizeObserver.disconnect();
    }, [viewMode, activeModuleId]);

    // Custom Controls Handlers


    const handleSelectCourse = (course: Course) => {
        if (!course) return;
        const c = course as Course & { preScore?: number | null };
        
        // Jika sudah ada progress atau sudah pernah mengisi pre-test, lewati overview
        if (c.progress > 0 || (c.preScore !== undefined && c.preScore !== null)) {
            handleStartCourse(c);
        } else {
            setActiveCourse(c);
            setViewMode('overview');
        }
    };

    const handleStartCourse = (course: Course) => {
        if (!course) return;

        // NEW: Inversion to allow only ONE course in-progress at a time
        // A course is in progress if progress > 0 and progress < 100, or pre-score is done but not finished.
        const activeInProgressCourse = courses.find(c => 
            c.id !== course.id && 
            c.progress < 100 && 
            (c.progress > 0 || (c as any).preScore !== null)
        );

        if (activeInProgressCourse) {
            setPopup({
                type: 'error',
                message: t('notifications.moduleInProgress', { title: activeInProgressCourse.title }),
                isOpen: true
            });
            return;
        }

        const c = course as Course & { preScore?: number | null };

        // Safety: If course is empty
        if ((!c.modules || c.modules.length === 0) && !c.preAssessment) {
            setPopup({ type: 'error', message: t('notifications.noMaterials'), isOpen: true });
            return;
        }

        // Set state to enter player view
        setViewMode('player');
        setActiveCourse(c);

        // Check for Course Pre-Assessment
        console.log("[PLAYER] handleStartCourse check:", { id: c.id, hasPre: !!c.preAssessment, preScore: c.preScore });
        
        if (!loadingResults && c.preAssessment && (c.preScore === undefined || c.preScore === null)) {
            setActiveQuiz({ quiz: c.preAssessment, moduleId: undefined, type: 'PRE' });
            if (c.modules?.length > 0) setActiveModuleId(c.modules[0].id);
            return;
        }

        // Pre-fill score if already taken
        if (c.preScore !== undefined && c.preScore !== null) {
            setPreAssessmentScore(c.preScore);
        }
        
        // Start from first incomplete module or auto-open assessment
        if (Array.isArray(c.modules) && c.modules.length > 0) {
            const incompleteModule = c.modules.find(m => !m.completed);
            
            // If all modules done, but final assessment exists and not passed yet
            if (!incompleteModule && c.assessment && !(c as any).isAssessmentPassed) {
                // Check if already passed assessment with 80%
                const passed = (assessmentScore !== null && assessmentScore >= 80);
                
                if (!passed) {
                    setActiveQuiz({ quiz: c.assessment, moduleId: undefined, type: 'POST' });
                    // Still set a module ID to maintain UI context behind the overlay
                    const lastMod = c.modules[c.modules.length - 1];
                    if (lastMod) setActiveModuleId(lastMod.id);
                    return;
                }
            }

            const targetModule = incompleteModule || c.modules[0];
            if (targetModule && targetModule.id) {
                setActiveModuleId(targetModule.id);
            }
        }
    };

    const handleBackToList = () => {
        setViewMode('list');
        setActiveCourse(null);
        setActiveModuleId(undefined);
        setActiveQuiz(undefined);
        setQuizAnswers({});
        setShowFeedback(false);
        setIsVideoCompleted(false);
    };

    // --- Views ---

    const handleCancelCourse = async (course: Course) => {
        setCourseToCancel(course);
    };

    const confirmCancelCourse = async () => {
        if (!courseToCancel) return;
        const course = courseToCancel;
        
        try {
            const res = await fetch(`${API_BASE_URL}/api/progress/${userId}/${course.id}`, {
                method: 'DELETE'
            });
            
            if (res.ok) {
                setPopup({ type: 'success', message: t('notifications.progressCancelled'), isOpen: true });
                // Reset local state for this course
                setQuizResults({});
                setAssessmentScore(null);
                setPreAssessmentScore(null);
                loadCourses(); // Refresh list to update progress bars
            } else {
                throw new Error();
            }
        } catch (e) {
            setPopup({ type: 'error', message: t('notifications.cancelProgressFailed'), isOpen: true });
        } finally {
            setCourseToCancel(null);
        }
    };

    if (viewMode === 'list') {
        return (
            <div className="max-w-7xl mx-auto p-4 md:p-8 pb-24 space-y-8 animate-fade-in">
                {/* Compact Hero Section */}
                <div className="relative overflow-hidden rounded-[32px] bg-gradient-to-br from-blue-700 via-indigo-700 to-purple-800 p-8 md:p-12 text-white shadow-xl group">
                    <div className="absolute -right-10 -top-10 w-40 h-40 bg-white/10 rounded-full blur-3xl group-hover:bg-white/20 transition-all duration-700"></div>
                    <div className="absolute -left-10 -bottom-10 w-60 h-60 bg-blue-400/10 rounded-full blur-3xl"></div>
                    <div className="relative z-10 flex flex-col md:flex-row justify-between items-center gap-8">
                        <div className="max-w-xl text-center md:text-left">
                            <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-md px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-[0.2em] border border-white/10 mb-4">
                                <div className="w-1.5 h-1.5 rounded-full bg-indigo-300 animate-pulse"></div>
                                {t('hero.badge')}
                            </div>
                            <h1 className="text-3xl md:text-4xl font-black mb-3 tracking-tight">
                                {t('hero.title')}
                            </h1>
                            <p className="text-blue-100/80 text-sm font-medium leading-relaxed max-w-lg">
                                {t('hero.subtitle')}
                            </p>
                        </div>
                        <div className="w-full md:w-auto shrink-0">
                            <div className="bg-white/10 backdrop-blur-md rounded-2xl p-4 border border-white/10 hover:bg-white/15 transition-all text-left md:min-w-[180px] flex flex-col">
                                <div className="flex items-start gap-3 mb-3">
                                    <div className="p-2 bg-blue-500 rounded-lg shadow-lg shadow-blue-500/20 shrink-0">
                                        <Clock size={18} />
                                    </div>
                                    <span className="text-[11px] font-bold text-blue-100 uppercase tracking-wide leading-tight">
                                        {t('hero.learningHours')}
                                    </span>
                                </div>
                                <div className="flex items-baseline gap-1 mt-auto">
                                    <span className="text-2xl md:text-3xl font-black tracking-tighter">{Math.round(onlineLearningHours * 10) / 10}</span>
                                    <span className="text-sm font-bold opacity-60">{t('hero.hoursUnit')}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Course Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {courses.map(course => (
                        <div 
                            key={course.id} 
                            className="bg-white rounded-[32px] border border-slate-100 shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group flex flex-col h-full"
                        >
                            {/* Card Header/Thumbnail Placeholder */}
                            <div className="h-40 bg-slate-50 rounded-t-[32px] relative overflow-hidden flex items-center justify-center group-hover:bg-indigo-50 transition-colors">
                                <div className="p-6 bg-white rounded-2xl shadow-sm text-indigo-600 group-hover:scale-110 transition-transform duration-500">
                                    <BookOpen size={32} />
                                </div>
                                <div className="absolute top-4 right-4 flex items-center gap-2 bg-white/90 backdrop-blur-sm px-2.5 py-1 rounded-lg text-[9px] font-black text-slate-600 shadow-sm border border-slate-100 uppercase tracking-wider">
                                    <Clock size={12} className="text-indigo-500" /> {course.duration}
                                </div>
                                {course.progress === 100 && (
                                    <div className="absolute bottom-4 left-4 flex flex-col items-start gap-1.5">
                                        <div className="bg-emerald-500 text-white px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider shadow-md flex items-center gap-1.5">
                                            <CheckCircle size={10} />
                                            {t('card.completed')}
                                        </div>
                                        {(course as any).completedAt && (
                                            <div className="bg-white/95 backdrop-blur-sm px-2 py-1 rounded-lg text-[8px] font-bold text-emerald-700 border border-emerald-100 shadow-sm flex items-center gap-1">
                                                <Calendar size={10} className="text-emerald-500" />
                                                {new Date((course as any).completedAt).toLocaleDateString('id-ID', { 
                                                    day: '2-digit', 
                                                    month: 'long', 
                                                    year: 'numeric' 
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            <div className="p-6 flex flex-col flex-1">
                                <h3 className="text-lg font-black text-slate-800 mb-2 line-clamp-2 leading-snug group-hover:text-indigo-600 transition-colors">
                                    {course.title}
                                </h3>
                                <p className="text-xs text-slate-500 font-medium line-clamp-3 mb-6 leading-relaxed flex-1">
                                    {course.description}
                                </p>

                                {/* Progress Section */}
                                <div className="mb-6 space-y-2">
                                    <div className="flex justify-between items-center text-[10px] font-bold">
                                        <span className="text-slate-400 uppercase tracking-widest">{t('card.progressLabel')}</span>
                                        <span className="text-indigo-600">{Math.round(course.progress)}%</span>
                                    </div>
                                    <div className="h-1.5 w-full bg-slate-50 rounded-full overflow-hidden">
                                        <div 
                                            className={`h-full transition-all duration-1000 ease-out rounded-full ${course.progress === 100 ? 'bg-emerald-500' : 'bg-indigo-600'}`}
                                            style={{ width: `${course.progress}%` }}
                                        ></div>
                                    </div>
                                </div>

                                <div className="flex items-center gap-3">
                                    <button
                                        onClick={() => handleSelectCourse(course)}
                                        className={`flex-1 py-3.5 rounded-2xl font-black text-[10px] uppercase tracking-widest transition-all flex items-center justify-center gap-2 active:scale-95 shadow-md
                                            ${course.progress === 100
                                                ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                                : (course.progress > 0 || (course as any).preScore !== null)
                                                    ? 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-indigo-200'
                                                    : 'bg-slate-900 text-white hover:bg-indigo-600'
                                            }`}
                                    >
                                        {course.progress === 100 ? t('card.review') : (course.progress > 0 || (course as any).preScore !== null) ? t('card.continue') : t('card.start')}
                                        <ChevronRight size={14} />
                                    </button>

                                    {(course.progress > 0 || (course as any).preScore !== null) && course.progress < 100 && (
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleCancelCourse(course);
                                            }}
                                            className="p-3.5 bg-red-50 text-red-500 rounded-2xl hover:bg-red-500 hover:text-white transition-all flex items-center justify-center shadow-sm"
                                            title={t('card.cancelProgressTooltip')}
                                        >
                                            <XCircle size={16} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
                <ConfirmationModal
                    isOpen={!!courseToCancel}
                    onClose={() => setCourseToCancel(null)}
                    onConfirm={confirmCancelCourse}
                    title={t('cancelModal.title')}
                    message={t('cancelModal.message', { title: courseToCancel?.title })}
                    confirmText={t('cancelModal.confirmText')}
                    variant="danger"
                />
                <PopupNotification
                    isOpen={popup.isOpen}
                    type={popup.type}
                    message={popup.message}
                    onClose={() => setPopup(prev => ({ ...prev, isOpen: false }))}
                />
            </div>
        );
    }

    if (viewMode === 'overview' && activeCourse) {
        return (
            <div className="max-w-4xl mx-auto p-4 md:p-8 animate-fade-in">
                <button 
                    onClick={handleBackToList}
                    className="flex items-center gap-2 text-slate-500 hover:text-indigo-600 transition-colors mb-6 font-semibold"
                >
                    <ArrowLeft size={20} />
                    {t('overview.backToModules')}
                </button>
                <div className="bg-white rounded-[32px] border border-slate-100 shadow-xl overflow-hidden flex flex-col">
                    <div className="bg-slate-900 p-8 md:p-12 text-white relative">
                        <div className="relative z-10">
                            <h1 className="text-3xl md:text-4xl font-black mb-4 tracking-tight">
                                {activeCourse.title}
                            </h1>
                            <div className="flex items-center gap-4 text-sm font-medium text-slate-300">
                                <div className="flex items-center gap-1.5 bg-white/10 px-3 py-1.5 rounded-lg backdrop-blur-sm">
                                    <Clock size={16} /> {activeCourse.duration}
                                </div>
                                <div className="flex items-center gap-1.5 bg-white/10 px-3 py-1.5 rounded-lg backdrop-blur-sm">
                                    <BookOpen size={16} /> {t('overview.modulesCount', { count: activeCourse.modules?.length || 0 })}
                                </div>
                            </div>
                        </div>
                        <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-600/20 rounded-full blur-3xl -mr-32 -mt-32"></div>
                    </div>
                    <div className="p-8 md:p-12 flex flex-col items-center">
                        <div className="w-full max-w-2xl mb-8">
                            <h3 className="text-xl font-bold text-slate-800 mb-4">{t('overview.moduleDescription')}</h3>
                            <div className="text-slate-600 leading-relaxed text-lg text-left">
                                {renderFormattedDescription(activeCourse.description)}
                            </div>
                        </div>
                        <PopupNotification
                            isOpen={popup.isOpen}
                            type={popup.type}
                            message={popup.message}
                            onClose={() => setPopup(prev => ({ ...prev, isOpen: false }))}
                        />
                        <button
                            onClick={() => handleStartCourse(activeCourse)}
                            className="bg-indigo-600 text-white hover:bg-indigo-700 px-12 py-4 rounded-2xl font-black text-sm uppercase tracking-widest shadow-xl shadow-indigo-200 transition-all active:scale-95 flex items-center gap-3"
                        >
                            {t('overview.process')} <ChevronRight size={20} />
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    const handleCompleteActiveModule = async (courseToUse = activeCourse, moduleToUse = activeModule) => {
        if (!courseToUse || !moduleToUse) return;

        try {
            const res = await fetch(`${API_BASE_URL}/api/progress/complete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    userId, 
                    employee_id: user.employee_id, 
                    courseId: courseToUse.id, 
                    moduleId: moduleToUse.id 
                })
            });

            if (!res.ok) {
                const errorData = await res.json().catch(() => ({}));
                // Status 400 here means a completion prerequisite wasn't met (e.g. Post-Test not passed yet) — guidance, not a system error.
                setPopup({ type: res.status === 400 ? 'warning' : 'error', message: errorData.error || t('notifications.saveProgressFailed'), isOpen: true });
                return;
            }

            const updatedCourse = { ...courseToUse };
            updatedCourse.modules = updatedCourse.modules.map(m =>
                m.id === moduleToUse.id ? { ...m, completed: true } : m
            );

            const currentIndex = updatedCourse.modules.findIndex(m => m.id === moduleToUse.id);
            const nextModule = updatedCourse.modules[currentIndex + 1];

            if (nextModule) {
                updatedCourse.modules = updatedCourse.modules.map(m =>
                    m.id === nextModule.id ? { ...m, locked: false } : m
                );
            }

            const completedCount = updatedCourse.modules.filter(m => m.completed).length;
            updatedCourse.progress = Math.round((completedCount / updatedCourse.modules.length) * 100);

            setCourses(prev => prev.map(c => c.id === updatedCourse.id ? updatedCourse : c));
            setActiveCourse(updatedCourse);

            if (nextModule) {
                setActiveModuleId(nextModule.id);
                setIsVideoCompleted(false); // Reset video state for next module
            } else {
                // Last module finished
                if (updatedCourse.assessment) {
                    setPopup({
                        type: 'success',
                        message: t('notifications.allModulesFinished'),
                        isOpen: true
                    });
                } else {
                    setPopup({ type: 'success', message: t('notifications.allMaterialsCompleted'), isOpen: true });
                }
            }
        } catch (err) {
            console.error("Completion error", err);
            setPopup({ type: 'error', message: t('notifications.savingProgressError'), isOpen: true });
        }
    };



    // --- Quiz Modal (Student) ---
    // --- Quiz Modal (Student) ---
    // Render Quiz as Overlay instead of full component replacement to keep Player DOM alive
    const renderQuizOverlay = () => {
        if (!activeQuiz) return null;
        
        const { quiz, moduleId, type: qType } = activeQuiz;

        return (
            <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md overflow-y-auto animate-in fade-in duration-200">
                <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh] ring-1 ring-white/20">
                    <div className="p-6 md:p-8 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                        <div>
                            <span className="text-xs font-bold text-blue-600 tracking-wider uppercase mb-1 block">
                                {qType === 'PRE' ? t('quiz.preTest') : (moduleId ? t('quiz.moduleQuiz') : t('quiz.finalAssessment'))}
                            </span>
                            <h2 className="font-bold text-2xl text-slate-900">{quiz.title}</h2>
                        </div>
                        <button 
                            onClick={() => {
                                if (qType === 'PRE') {
                                    handleBackToList();
                                } else {
                                    setActiveQuiz(undefined);
                                    setQuizAnswers({});
                                    setShowFeedback(false);
                                }
                            }} 
                            className="p-2 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors"
                        >
                            <X size={24} />
                        </button>
                    </div>

                    {qType === 'POST' && (
                        <div className="bg-amber-50 border-b border-amber-100 px-6 py-3 flex items-center gap-3">
                            <AlertCircle size={18} className="text-amber-600 shrink-0" />
                            <p className="text-amber-800 text-sm font-medium">
                                {t('quiz.passingStandard')} <span className="font-bold">{t('quiz.minScore', { score: moduleId ? 100 : 80 })}</span>
                                {(() => {
                                    const score = moduleId ? quizResults[moduleId] : assessmentScore;
                                    if (score !== undefined && score !== null) {
                                        return (
                                            <>
                                                <span className="mx-2 text-amber-300">|</span>
                                                {t('quiz.lastScore')} <span className={`font-bold ${score < (moduleId ? 100 : 80) ? 'text-red-600' : 'text-green-600'}`}>{score}</span>
                                            </>
                                        );
                                    }
                                    return null;
                                })()}
                                {' '}{t('quiz.answerCarefully')}
                            </p>
                        </div>
                    )}

                    <div className="p-6 md:p-8 overflow-y-auto space-y-8">
                        {Array.isArray(quiz.questions) && quiz.questions.map((q, qIdx) => (
                            <div key={q.id || qIdx} className="space-y-4">
                                <p className="font-semibold text-lg text-slate-900 leading-relaxed">
                                    <span className="text-slate-900/40 mr-2">{qIdx + 1}.</span> {q.question}
                                </p>
                                <div className="space-y-3 pl-0 md:pl-6">
                                    {Array.isArray(q.options) && q.options.map((opt, optIdx) => {
                                        const isSelected = quizAnswers[q.id || qIdx] === optIdx;
                                        let feedbackClass = '';
                                        if (showFeedback && qType !== 'POST') {
                                            if (lastScore >= (moduleId ? 100 : 80) || qType === 'PRE') {
                                                if (q.correctAnswer === optIdx) feedbackClass = 'bg-green-100 border-green-500 text-green-900 ring-1 ring-green-500';
                                                else if (isSelected) feedbackClass = 'bg-red-50 border-red-300 text-red-800 ring-1 ring-red-300';
                                            } else if (isSelected) {
                                                feedbackClass = 'bg-red-50 border-red-300 text-red-800 ring-1 ring-red-300';
                                            }
                                        }

                                        return (
                                            <label key={optIdx} className={`group flex items-center gap-4 p-4 rounded-xl border cursor-pointer transition-all ${feedbackClass || (isSelected ? 'border-blue-500 bg-blue-50 text-blue-900 ring-1 ring-blue-500' : 'border-slate-200 hover:border-blue-300 hover:bg-slate-50 text-slate-700')}`}>
                                                <input
                                                    type="radio"
                                                    checked={isSelected}
                                                    onChange={() => !showFeedback && setQuizAnswers(prev => ({ ...prev, [q.id || qIdx]: optIdx }))}
                                                    className="w-4 h-4 text-blue-600"
                                                />
                                                <span className="font-medium flex-1">{opt}</span>
                                                {showFeedback && qType !== 'POST' && q.correctAnswer === optIdx && <CheckCircle size={18} className="text-green-600" />}
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="p-6 md:p-8 border-t border-slate-100 bg-slate-50 flex flex-col md:flex-row items-center justify-between gap-4">
                        {showFeedback ? (
                            <div className="flex items-center gap-4 flex-1 justify-between w-full">
                                <div className="flex flex-col gap-2">
                                    <div className={`px-4 py-2 rounded-lg font-bold text-sm inline-block w-fit ${lastScore >= (moduleId ? 100 : 80) || qType === 'PRE' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                        {t('quiz.score', { score: lastScore })}
                                    </div>
                                    {lastScore < (moduleId ? 100 : 80) && qType === 'POST' && (
                                        <p className="text-sm text-red-600 font-semibold animate-bounce mt-1">
                                            {t('quiz.retryWarning', { score: moduleId ? 100 : 80 })}
                                        </p>
                                    )}
                                </div>
                                    <button
                                        onClick={() => {
                                            if (lastScore < (moduleId ? 100 : 80) && qType === 'POST') {
                                                setShowFeedback(false);
                                                setQuizAnswers({});
                                            } else {
                                                setShowFeedback(false);
                                                setActiveQuiz(undefined);
                                                setQuizAnswers({});
                                                
                                                // AUTO-NEXT: If passed module quiz, complete it automatically
                                                if (lastScore >= 100 && qType === 'POST' && moduleId) {
                                                    handleCompleteActiveModule();
                                                }
                                                // Also close quiz if it's the Final Assessment and passed
                                                if (lastScore >= 80 && qType === 'POST' && !moduleId) {
                                                    setActiveQuiz(undefined);
                                                    setPopup({ type: 'success', message: t('notifications.passedCourse'), isOpen: true });
                                                }
                                            }
                                        }}
                                        className="bg-slate-900 text-white px-8 py-2.5 rounded-xl font-bold hover:bg-blue-600 transition-colors shadow-lg"
                                    >
                                        {lastScore < (moduleId ? 100 : 80) && qType === 'POST' ? t('quiz.retry') : t('quiz.continue')}
                                    </button>
                            </div>
                        ) : (
                            <button
                                onClick={async () => {
                                    if (Object.keys(quizAnswers).length < quiz.questions.length) {
                                        setPopup({ type: 'error', message: t('notifications.answerAllQuestions'), isOpen: true });
                                        return;
                                    }
                                    
                                    let correct = 0;
                                    quiz.questions.forEach((q, idx) => {
                                        if (quizAnswers[q.id || idx] === q.correctAnswer) correct++;
                                    });
                                    const score = Math.round((correct / quiz.questions.length) * 100);
                                    setLastScore(score);

                                    try {
                                        const res = await fetch(`${API_BASE_URL}/api/quiz/submit`, {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({
                                                studentId: user.id || userId,
                                                employee_id: user.employee_id,
                                                studentName: user.name,
                                                courseId: activeCourse?.id,
                                                moduleId: moduleId || null,
                                                score,
                                                quizType: qType
                                            })
                                        });

                                        if (!res.ok) throw new Error();
                                        
                                        if (qType === 'POST') {
                                            // Update local state first
                                            if (moduleId) {
                                                setQuizResults(prev => ({ ...prev, [moduleId]: score }));
                                            } else {
                                                setAssessmentScore(score);
                                            }

                                            // Only auto-proceed if passed
                                            const passingScore = moduleId ? 100 : 80;
                                            if (score >= passingScore) {
                                                if (moduleId) {
                                                    setActiveQuiz(undefined);
                                                    setQuizAnswers({});
                                                    setShowFeedback(false);
                                                    handleCompleteActiveModule();
                                                } else {
                                                    setActiveQuiz(undefined);
                                                    setQuizAnswers({});
                                                    setShowFeedback(false);
                                                    setPopup({ type: 'success', message: t('notifications.passedCourse'), isOpen: true });
                                                }
                                            } else {
                                                // Show feedback with Score and Retry
                                                setShowFeedback(true);
                                            }
                                        } else {
                                            // For PRE tests, still show feedback or just close
                                            setShowFeedback(true);
                                            if (moduleId) {
                                                setPreQuizResults(prev => ({ ...prev, [moduleId]: score }));
                                            } else {
                                                setPreAssessmentScore(score);
                                            }
                                        }
                                    } catch {
                                        setPopup({ type: 'error', message: t('notifications.submitScoreFailed'), isOpen: true });
                                    }
                                }}
                                className="w-full bg-blue-600 text-white px-8 py-3 rounded-xl font-bold hover:bg-blue-700 transition-all shadow-lg"
                            >
                                {t('quiz.submitAnswers')}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        );
    };




    const handleDownloadCertificate = async () => {
        if (!activeCourse || assessmentScore === null) return;

        setIsDownloading(true);
        try {
            // 1. Issue (or fetch existing) certificate record from the server.
            // Server re-validates the course has an assessment and the student passed it before persisting anything.
            const issueRes = await fetch(`${API_BASE_URL}/api/online-certificates/issue`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    courseId: activeCourse.id,
                    userId: user.id,
                    employeeId: user.employee_id || null,
                    employeeName: user.name
                })
            });
            if (!issueRes.ok) throw new Error('Not eligible for certificate');
            const issued = await issueRes.json();

            // 2. Generate a QR code that points to the public verification page.
            const verifyUrl = `${window.location.origin}/verify/${issued.serial}`;
            const qrDataUrl = await QRCode.toDataURL(verifyUrl, { margin: 1, width: 200 });

            setCertInfo({
                certNo: issued.certNo,
                serial: issued.serial,
                qrDataUrl,
                completionDate: issued.completionDate ? new Date(issued.completionDate) : new Date(),
                issuedIn: issued.issuedIn
            });

            // Wait for the hidden certificate DOM to repaint with the new QR/cert data before capturing it,
            // and for the certificate's script webfont to finish loading so it doesn't fall back to a system font.
            await Promise.all([
                document.fonts.ready,
                new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            ]);

            const element = document.getElementById('online-certificate-content');
            if (!element) return;

            // Temporarily show the element for html2canvas
            const parent = element.parentElement;
            if (parent) parent.style.display = 'block';
            element.style.display = 'block';

            const canvas = await html2canvas(element, {
                scale: 3, // Higher resolution
                useCORS: true,
                logging: false,
                backgroundColor: '#ffffff'
            });

            const imgData = canvas.toDataURL('image/jpeg', 0.95);
            const pdf = new jsPDF({
                orientation: 'landscape',
                unit: 'px',
                format: [canvas.width, canvas.height]
            });

            pdf.addImage(imgData, 'JPEG', 0, 0, canvas.width, canvas.height);
            pdf.save(`Certificate_${activeCourse.title.replace(/\s+/g, '_')}_${user.name.replace(/\s+/g, '_')}.pdf`);

            // Hide it back
            if (parent) parent.style.display = 'none';
            element.style.display = 'none';
            setPopup({ type: 'success', message: t('notifications.certificateDownloaded'), isOpen: true });
        } catch (err) {
            console.error('Certificate generation failed:', err);
            setPopup({ type: 'error', message: t('notifications.certificateGenerationFailed'), isOpen: true });
        } finally {
            setIsDownloading(false);
        }
    };

    // --- Player View ---
    if (!activeCourse) return null;

    return (
        <div className="flex flex-col h-[calc(100dvh-104px)] lg:h-[calc(100dvh-120px)] bg-slate-900">
            {/* Header */}
            <div className="bg-slate-900 border-b border-slate-800 p-2.5 lg:p-4 flex items-center justify-between z-20 shadow-md shrink-0">
                <div className="flex items-center gap-3 lg:gap-4 min-w-0">
                    <button onClick={handleBackToList} className="p-2 hover:bg-slate-800 rounded-full text-slate-400 hover:text-white transition-colors shrink-0">
                        <ArrowLeft size={20} className="lg:hidden" />
                        <ArrowLeft size={24} className="hidden lg:block" />
                    </button>
                    <h2 className="font-bold text-sm lg:text-lg text-white tracking-wide truncate">{activeCourse.title}</h2>
                </div>
            </div>

            <div className="flex flex-col lg:flex-row flex-1 min-h-0 overflow-hidden">
                <div className="shrink lg:flex-1 min-h-0 overflow-hidden lg:overflow-y-auto flex flex-col bg-slate-950 relative">
                    <div className="w-full h-full flex flex-col">
                        <div className="flex items-center justify-center p-2 lg:p-10 lg:flex-1 lg:min-h-[400px]">
                            <div ref={videoContainerRef} className="w-full max-w-[280px] mx-auto lg:max-w-5xl lg:mx-0 aspect-video bg-black rounded-2xl overflow-hidden shadow-2xl relative ring-1 ring-slate-800 group">
                                {activeModule?.videoType === 'gdrive' && activeModule.videoId ? (
                                    <iframe
                                        key={activeModule.id}
                                        src={driveEmbedUrl(activeModule.videoId)}
                                        title={activeModule.title}
                                        allow="autoplay; fullscreen"
                                        allowFullScreen
                                        className="absolute inset-0 w-full h-full border-0"
                                    />
                                ) : activeModule?.videoType === 'youtube' && activeModule.videoId ? (
                                    <div id="youtube-player" className="absolute inset-0" />
                                ) : (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-500 bg-slate-900/50 backdrop-blur-sm">
                                        <PlayCircle size={64} className="mb-4 opacity-50" />
                                        <p>{t('player.videoUnavailable')}</p>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Video Info Area */}
                        <div className="bg-slate-900 border-t border-slate-800 p-2.5 md:p-10 pb-2.5 md:pb-20">
                            <div className="max-w-5xl mx-auto flex flex-col md:flex-row gap-2 md:gap-8 justify-between items-start">
                                <div>
                                    <div className="flex-1">
                                        <h1 className="text-sm md:text-2xl font-bold text-white mb-1 md:mb-2 line-clamp-1 md:line-clamp-none">{activeModule?.title || t('player.materialTitleFallback')}</h1>
                                        <div className="flex items-center gap-4 text-white/60 text-sm">
                                            <div className="flex items-center gap-1.5 bg-white/10 px-2 py-0.5 md:px-3 md:py-1 rounded-full backdrop-blur-md text-xs md:text-sm">
                                                <Clock size={12} className="md:hidden" /> <Clock size={14} className="hidden md:block" /> {activeModule?.duration || t('player.durationFallback')}
                                            </div>
                                        </div>
                                        {isDriveModule && !activeModule?.completed && (
                                            <p className={`mt-2 text-xs md:text-sm font-semibold ${isVideoCompleted ? 'text-emerald-400' : 'text-amber-300'}`}>
                                                {isVideoCompleted
                                                    ? t('player.driveWatchDone')
                                                    : t('player.driveWatchProgress', { watched: formatClock(driveWatched), required: formatClock(driveRequiredSeconds) })}
                                            </p>
                                        )}
                                    </div>
                                    <p className="hidden md:block text-slate-400 leading-relaxed max-w-2xl mt-4">
                                        {t('player.moduleHint')}
                                    </p>
                                </div>
                                <div className="flex gap-3">
                                    {/* Control Buttons */}
                                    {activeModule?.quiz && activeModule.id ? (
                                        // If module has quiz, render Quiz Button first if not passed
                                        (quizResults[activeModule.id] >= 100 || activeModule.completed) ? (
                                            <div className="flex flex-col md:flex-row items-center gap-4">
                                                <span className="bg-green-100 text-green-700 px-4 py-3 rounded-xl font-bold flex items-center gap-2">
                                                    <CheckCircle size={20} /> {quizResults[activeModule.id] ? t('player.passedWithScore', { score: quizResults[activeModule.id] }) : t('player.passed')}
                                                </span>
                                                {!activeModule.completed && (
                                                    <button
                                                        onClick={() => handleCompleteActiveModule()}
                                                        className="bg-green-600 text-white px-6 py-3 rounded-xl font-bold hover:bg-green-700 shadow-lg flex items-center gap-2 transition-all hover:scale-105"
                                                    >
                                                        {t('player.finishAndContinue')} <ChevronRight size={18} />
                                                    </button>
                                                )}
                                            </div>
                                        ) : loadingResults ? (
                                            <button disabled className="bg-slate-300 text-slate-500 px-6 py-3 rounded-xl font-bold shadow-sm flex items-center gap-2 cursor-wait">
                                                <div className="w-5 h-5 border-2 border-slate-500 border-t-transparent rounded-full animate-spin"></div>
                                                {t('player.checkingStatus')}
                                            </button>
                                        ) : (
                                            <div className="flex flex-col items-end gap-1 md:gap-2">
                                                <button
                                                    disabled={!isVideoCompleted && !activeModule.completed}
                                                    onClick={() => setActiveQuiz({ quiz: activeModule.quiz!, moduleId: activeModule.id, type: 'POST' })}
                                                    className={`px-3 py-1.5 text-xs md:px-8 md:py-3 md:text-base rounded-xl font-bold shadow-lg transition-all flex items-center gap-1.5 md:gap-2 ${(!isVideoCompleted && !activeModule.completed) ? 'bg-slate-300 text-slate-500 cursor-not-allowed' : 'bg-blue-600 text-white hover:bg-blue-500 animate-pulse'}`}
                                                >
                                                    {(!isVideoCompleted && !activeModule.completed) && <Lock size={14} className="md:hidden" />}
                                                    {(!isVideoCompleted && !activeModule.completed) && <Lock size={18} className="hidden md:block" />}
                                                    {(activeModule.quiz.questions && activeModule.quiz.questions.length > 0) ? t('player.takeQuizWithQuestions', { count: activeModule.quiz.questions.length }) : t('player.takeQuiz')}
                                                </button>
                                                {(!isVideoCompleted && !activeModule.completed) && (
                                                    <span className="hidden md:flex text-amber-600 text-sm font-medium items-center gap-1">
                                                        <AlertCircle size={14} /> {t('player.watchToUnlockQuiz')}
                                                    </span>
                                                )}
                                            </div>
                                        )
                                    ) : (
                                        <>
                                            {(() => {
                                                if (!activeModule) return null;
                                                const hasPassedQuiz = activeModule.quiz && activeModule.quiz.questions && activeModule.quiz.questions.length > 0 && (quizResults[activeModule.id] || 0) >= 100;
                                                const isAllowed = isVideoCompleted || hasPassedQuiz || activeModule.completed;
                                                
                                                if (!isAllowed) {
                                                    return (
                                                        <button
                                                            disabled={true}
                                                            className="px-6 py-3 rounded-xl font-bold bg-slate-700 text-slate-400 cursor-not-allowed flex items-center gap-2"
                                                        >
                                                            <Lock size={18} /> {t('player.watchUntilFinished')}
                                                        </button>
                                                    );
                                                }
                                                return null;
                                            })()}
                                            {activeModule && (isVideoCompleted || (activeModule.quiz && activeModule.quiz.questions && activeModule.quiz.questions.length > 0 && (quizResults[activeModule.id] || 0) >= 100) || activeModule.completed) && !activeModule.completed && (

                                                <div className="flex gap-2">
                                                    {!isDriveModule && <button
                                                        onClick={() => {
                                                            if (playerRef.current && playerRef.current.loadVideoById && activeModule?.videoId) {
                                                                playerRef.current.loadVideoById({
                                                                    videoId: activeModule.videoId,
                                                                    startSeconds: 0
                                                                });
                                                                setIsVideoCompleted(false);
                                                            } else if (playerRef.current && playerRef.current.seekTo) {
                                                                playerRef.current.seekTo(0, true);
                                                                playerRef.current.playVideo();
                                                                setIsVideoCompleted(false);
                                                            }
                                                        }}
                                                        className="px-6 py-3 rounded-xl font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all flex items-center gap-2"
                                                    >
                                                        <PlayCircle size={20} /> {t('player.replay')}
                                                    </button>}
                                                    {activeModule?.quiz && activeModule.quiz.questions && activeModule.quiz.questions.length > 0 && activeModule.id && (!quizResults[activeModule.id] || quizResults[activeModule.id] < 100) ? (
                                                        <button
                                                            onClick={() => { if (activeModule) setActiveQuiz({ quiz: activeModule.quiz!, moduleId: activeModule.id, type: 'POST' }); }}
                                                            className="flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700 transition-all shadow-lg group"
                                                        >
                                                            <BookOpen size={20} className="group-hover:scale-110 transition-transform" /> {t('player.startModuleQuiz')}
                                                        </button>
                                                    ) : (
                                                        <button
                                                            onClick={() => handleCompleteActiveModule()}
                                                            className="px-6 py-3 rounded-xl font-bold shadow-lg transition-all flex items-center gap-2 bg-green-600 text-white hover:bg-green-500 hover:shadow-green-500/20 group"
                                                        >
                                                            <CheckCircle size={20} className="group-hover:scale-110 transition-transform" /> {t('player.finishAndContinue')}
                                                        </button>
                                                    )}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Sidebar (Right/Bottom) - Light Theme for Readability */}
                <div className="w-full lg:w-[400px] flex-1 min-h-[46%] lg:min-h-0 lg:flex-none bg-white border-l border-slate-200 flex flex-col lg:shrink-0 z-10 shadow-xl overflow-hidden lg:overflow-visible">
                    <div className="p-2.5 md:p-6 border-b border-slate-100 bg-white sticky top-0 font-sans shrink-0">
                        <div className="flex justify-between items-start">
                            <div>
                                <h3 className="font-bold text-slate-800 text-sm md:text-lg">{t('sidebar.materialList')}</h3>
                                <p className="text-xs md:text-sm text-slate-400">
                                    {t('sidebar.materialsCompleted', { completed: activeCourse.modules.filter(m => m.completed).length, total: activeCourse.modules.length })}
                                </p>
                            </div>
                            {activeCourse.preAssessment && preAssessmentScore !== null && (
                                <div className="text-right">
                                    <div className="text-[9px] md:text-[10px] font-bold text-amber-600 uppercase tracking-tight">{t('sidebar.preTestScore')}</div>
                                    <div className="text-sm md:text-lg font-black text-amber-500">{preAssessmentScore}</div>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="shrink-0 min-h-0 lg:flex-1 lg:overflow-y-auto">
                        {/* Course Pre-Test (if any and not taken) */}
                        {activeCourse.preAssessment && preAssessmentScore === null && (
                            <div className="p-2.5 md:p-4 pb-0 space-y-2 md:space-y-3">
                                <button
                                    onClick={() => setActiveQuiz({ quiz: activeCourse.preAssessment!, moduleId: undefined, type: 'PRE' })}
                                    className="w-full p-2.5 md:p-4 rounded-xl flex items-center gap-2.5 md:gap-4 text-left border-2 border-amber-200 bg-amber-50 hover:bg-amber-100 transition-all shadow-sm"
                                >
                                    <div className="w-7 h-7 md:w-10 md:h-10 shrink-0 rounded-full flex items-center justify-center bg-amber-600 text-white shadow-lg shadow-amber-200">
                                        <BookOpen size={16} className="md:hidden" />
                                        <BookOpen size={20} className="hidden md:block" />
                                    </div>
                                    <div className="flex-1">
                                        <p className="font-bold text-amber-900 leading-tight text-xs md:text-base">{t('sidebar.modulePreTest')}</p>
                                        <p className="text-[9px] md:text-[10px] text-amber-700 font-medium uppercase tracking-wider mt-0.5 md:mt-1">{t('sidebar.mandatory')}</p>
                                    </div>
                                    <ChevronRight size={18} className="text-amber-400" />
                                </button>
                            </div>
                        )}
                        <div className="p-2.5 md:p-4 space-y-1.5 md:space-y-2">
                            {(activeCourse.modules || []).map((mod, idx) => {
                                const isActive = mod.id === activeModuleId;
                                const isLocked = mod.locked;
                                const isCompleted = mod.completed;

                                return (
                                    <button
                                        key={mod.id}
                                        onClick={() => !isLocked && setActiveModuleId(mod.id)}
                                        disabled={isLocked}
                                        className={`w-full p-2 md:p-4 rounded-xl flex items-start gap-2.5 md:gap-4 text-left transition-all duration-200 group
                                            ${isActive
                                                ? 'bg-blue-50 ring-1 ring-blue-100 shadow-sm'
                                                : 'hover:bg-slate-50 border border-transparent'}
                                            ${isLocked ? 'opacity-50 grayscale cursor-not-allowed' : ''}
                                        `}
                                    >
                                        <div className={`mt-0.5 shrink-0 w-5 h-5 md:w-6 md:h-6 rounded-full flex items-center justify-center border transition-colors
                                            ${isCompleted
                                                ? 'bg-green-500 border-green-500 text-white'
                                                : isActive
                                                    ? 'bg-blue-500 border-blue-500 text-white'
                                                    : 'border-slate-300 text-slate-400'}
                                        `}>
                                            {isCompleted ? (
                                                <CheckCircle size={13} />
                                            ) : isLocked ? (
                                                <Lock size={11} />
                                            ) : isActive ? (
                                                <div className="w-1.5 h-1.5 md:w-2 md:h-2 bg-white rounded-full animate-pulse" />
                                            ) : (
                                                <span className="text-[10px] md:text-xs font-medium">{idx + 1}</span>
                                            )}
                                        </div>

                                        <div className="flex-1 min-w-0">
                                            <p className={`text-xs md:text-sm font-semibold line-clamp-1 md:line-clamp-2 ${isActive ? 'text-blue-900' : 'text-slate-700'}`}>
                                                {mod.title}
                                            </p>
                                            <div className="flex items-center gap-3 mt-1 md:mt-1.5">
                                                <span className="text-[10px] md:text-xs text-slate-400 flex items-center gap-1">
                                                    <Clock size={11} /> {mod.duration}
                                                </span>
                                                {mod.quiz && (
                                                    <div className={`flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider
                                                            ${quizResults[mod.id] !== undefined ? 'text-green-600' : 'text-slate-400 opacity-60'}
                                                        `}>
                                                        <BookOpen size={12} />
                                                        {quizResults[mod.id] !== undefined ? t('sidebar.moduleQuizWithScore', { score: quizResults[mod.id] }) : t('sidebar.moduleQuiz')}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Assessment & Finish Button */}
                    {activeCourse.assessment && (
                        <div className="p-2.5 pt-0 md:p-4 md:pt-0 space-y-3 shrink-0">
                            {/* State 1: Ready to take Assessment */}
                            {(!assessmentScore || assessmentScore < 80) ? (
                                <button
                                    onClick={() => {
                                        if (activeCourse.progress < 90) {
                                            setPopup({ type: 'error', message: t('notifications.finalAssessmentRequired'), isOpen: true });
                                            return;
                                        }
                                        if (activeCourse.assessment) {
                                            setActiveQuiz({ quiz: activeCourse.assessment, moduleId: undefined, type: 'POST' });
                                        }
                                    }}
                                    disabled={activeCourse.progress < 90}
                                    className={`w-full p-2.5 md:p-4 rounded-xl flex items-center gap-2.5 md:gap-4 text-left transition-all border-2 border-dashed
                                            ${activeCourse.progress >= 90
                                            ? 'border-indigo-400 bg-indigo-50 hover:bg-indigo-100 cursor-pointer shadow-sm animate-pulse'
                                            : 'border-slate-200 bg-slate-50 cursor-not-allowed opacity-60'}
                                        `}
                                >
                                    <div className={`w-7 h-7 md:w-10 md:h-10 shrink-0 rounded-full flex items-center justify-center ${activeCourse.progress >= 90 ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-400'}`}>
                                        <Award size={16} className="md:hidden" />
                                        <Award size={20} className="hidden md:block" />
                                    </div>
                                    <div>
                                        <p className={`font-bold text-xs md:text-base ${activeCourse.progress >= 90 ? 'text-indigo-900' : 'text-slate-500'}`}>{t('sidebar.finalAssessmentTitle')}</p>
                                        <p className="text-[9px] md:text-[10px] text-slate-500 font-medium">
                                            {activeCourse.progress >= 90
                                                ? (assessmentScore !== null && assessmentScore < 80
                                                    ? t('sidebar.finalAssessmentRetry', { score: assessmentScore })
                                                    : t('sidebar.finalAssessmentStart'))
                                                : t('sidebar.finalAssessmentLocked')}
                                        </p>
                                    </div>
                                </button>
                            ) : (
                                <div className="p-4 rounded-xl flex items-center gap-4 text-left border-2 border-green-200 bg-green-50 shadow-sm">
                                    <div className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center bg-green-600 text-white shadow-md">
                                        <CheckCircle size={20} />
                                    </div>
                                    <div>
                                        <p className="font-bold text-green-900">{t('sidebar.finalAssessmentCompleted')}</p>
                                        <p className="text-xs text-green-700 mb-4">
                                            {t('sidebar.finalScore', { score: assessmentScore })}
                                        </p>
                                        <button
                                            onClick={handleDownloadCertificate}
                                            disabled={isDownloading}
                                            className="w-full bg-emerald-600 text-white px-4 py-3 rounded-xl font-bold hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-200 flex items-center justify-center gap-2 active:scale-95 disabled:opacity-50"
                                        >
                                            {isDownloading ? (
                                                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                            ) : (
                                                <Download size={18} />
                                            )}
                                            {t('sidebar.downloadCertificate')}
                                        </button>
                                    </div>
                                </div>
                            )}


                        </div>
                    )}

                </div>
            </div>




            {/* MODAL OVERLAYS */}
            {renderQuizOverlay()}
            
            <PopupNotification
                isOpen={popup.isOpen}
                type={popup.type}
                message={popup.message}
                onClose={() => {
                    setPopup(prev => ({ ...prev, isOpen: false }));
                    // If it was the final module completion message
                    if (popup.message === t('notifications.allModulesFinished')) {
                        if (activeCourse?.assessment) {
                            setActiveQuiz({ quiz: activeCourse.assessment, moduleId: undefined, type: 'POST' });
                        }
                    } else if (popup.message === t('notifications.moduleCompleted') || popup.message === t('notifications.allMaterialsCompleted')) {
                        handleBackToList();
                    }
                }}
            />

            {/* Hidden Certificate Content for PDF Generation */}
            <div style={{ position: 'absolute', top: '-9999px', left: '-9999px', display: 'none' }}>
                {activeCourse && certInfo && (
                    <InternalCertificateTemplate
                        elementId="online-certificate-content"
                        employeeName={user.name}
                        trainingTitle={activeCourse.title}
                        date={certInfo.completionDate}
                        certNo={certInfo.certNo}
                        serial={certInfo.serial}
                        qrDataUrl={certInfo.qrDataUrl}
                        role="online"
                        issuedIn={certInfo.issuedIn}
                    />
                )}
            </div>
        </div>
    );
};



export default CoursePlayer;
