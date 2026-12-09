// Online-module videos: a YouTube video id, or a Google Drive file id for recordings that aren't on
// YouTube (e.g. internal training recordings).

// The file id from a Google Drive link (".../file/d/<id>/view", "...open?id=<id>", "...uc?id=<id>"),
// or null when the text isn't a Drive link.
export const parseDriveFileId = (value: string): string | null => {
    if (!/drive\.google\.com|docs\.google\.com/.test(value)) return null;
    const path = value.match(/\/file\/d\/([\w-]{10,})/) || value.match(/\/d\/([\w-]{10,})/);
    if (path) return path[1];
    const param = value.match(/[?&]id=([\w-]{10,})/);
    return param ? param[1] : null;
};

// The YouTube video id from a youtube.com / youtu.be link, or null when the text isn't one.
export const parseYoutubeId = (value: string): string | null => {
    if (!/youtube\.com|youtu\.be/.test(value)) return null;
    try {
        const url = new URL(value.startsWith('http') ? value : `https://${value}`);
        if (url.hostname.includes('youtu.be')) return url.pathname.slice(1) || null;
        return url.searchParams.get('v') || url.pathname.match(/\/(?:embed|shorts|live)\/([\w-]+)/)?.[1] || null;
    } catch {
        return null;
    }
};

export const driveEmbedUrl = (fileId: string) => `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;

// A module's duration in seconds. Stored as "mm:ss" (minutes may exceed 60) or a plain minute count -
// the same forms the server's parseModuleDuration reads for learning hours.
export const moduleDurationSeconds = (duration?: string | null): number => {
    if (!duration) return 0;
    const s = String(duration).trim();
    if (s.includes(':')) {
        const [mm, ss] = s.split(':').map(Number);
        return Math.max(0, Math.round((mm || 0) * 60 + (ss || 0)));
    }
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 60) : 0;
};

// A Drive video can't report playback to the LMS, so its module counts as watched once the learner
// has had it open (tab visible) for this share of its duration.
export const DRIVE_WATCH_RATIO = 0.8;
