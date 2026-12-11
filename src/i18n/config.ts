import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enCommon from './locales/en/common.json';
import enLogin from './locales/en/loginPage.json';
import enDashboardLayout from './locales/en/dashboardLayout.json';
import enDashboardHome from './locales/en/dashboardHome.json';
import enAdminDashboard from './locales/en/adminDashboard.json';
import enAdminReadingLog from './locales/en/adminReadingLog.json';
import enConfirmationModal from './locales/en/confirmationModal.json';
import enCoursePlayer from './locales/en/coursePlayer.json';
import enExternalTraining from './locales/en/externalTraining.json';
import enFeedbackModal from './locales/en/feedbackModal.json';
import enHelpPage from './locales/en/helpPage.json';
import enHRReportGenerator from './locales/en/hrReportGenerator.json';
import enIDPPage from './locales/en/idpPage.json';
import enIncentiveManager from './locales/en/incentiveManager.json';
import enLearningReport from './locales/en/learningReport.json';
import enLMSCalendar from './locales/en/lmsCalendar.json';
import enOnlineModulesManager from './locales/en/onlineModulesManager.json';
import enPopupNotification from './locales/en/popupNotification.json';
import enPostTrainingEvaluationManager from './locales/en/postTrainingEvaluationManager.json';
import enPostTrainingEvaluationTeam from './locales/en/postTrainingEvaluationTeam.json';
import enPostTrainingEvaluationMine from './locales/en/postTrainingEvaluationMine.json';
import enQuizReportList from './locales/en/quizReportList.json';
import enReadingLogPage from './locales/en/readingLogPage.json';
import enTrainingExternalManager from './locales/en/trainingExternalManager.json';
import enTrainingInternalList from './locales/en/trainingInternalList.json';
import enTrainingPlan from './locales/en/trainingPlan.json';
import enUserManagement from './locales/en/userManagement.json';
import enCompetencyTemplate from './locales/en/competencyTemplate.json';
import enCompetencyTags from './locales/en/competencyTags.json';
import enCompetencyTeam from './locales/en/competencyTeam.json';
import enCompetencyApprovals from './locales/en/competencyApprovals.json';
import enActivityLog from './locales/en/activityLog.json';
import enLeaderboard from './locales/en/leaderboard.json';

import idCommon from './locales/id/common.json';
import idLogin from './locales/id/loginPage.json';
import idDashboardLayout from './locales/id/dashboardLayout.json';
import idDashboardHome from './locales/id/dashboardHome.json';
import idAdminDashboard from './locales/id/adminDashboard.json';
import idAdminReadingLog from './locales/id/adminReadingLog.json';
import idConfirmationModal from './locales/id/confirmationModal.json';
import idCoursePlayer from './locales/id/coursePlayer.json';
import idExternalTraining from './locales/id/externalTraining.json';
import idFeedbackModal from './locales/id/feedbackModal.json';
import idHelpPage from './locales/id/helpPage.json';
import idHRReportGenerator from './locales/id/hrReportGenerator.json';
import idIDPPage from './locales/id/idpPage.json';
import idIncentiveManager from './locales/id/incentiveManager.json';
import idLearningReport from './locales/id/learningReport.json';
import idLMSCalendar from './locales/id/lmsCalendar.json';
import idOnlineModulesManager from './locales/id/onlineModulesManager.json';
import idPopupNotification from './locales/id/popupNotification.json';
import idPostTrainingEvaluationManager from './locales/id/postTrainingEvaluationManager.json';
import idPostTrainingEvaluationTeam from './locales/id/postTrainingEvaluationTeam.json';
import idPostTrainingEvaluationMine from './locales/id/postTrainingEvaluationMine.json';
import idQuizReportList from './locales/id/quizReportList.json';
import idReadingLogPage from './locales/id/readingLogPage.json';
import idTrainingExternalManager from './locales/id/trainingExternalManager.json';
import idTrainingInternalList from './locales/id/trainingInternalList.json';
import idTrainingPlan from './locales/id/trainingPlan.json';
import idUserManagement from './locales/id/userManagement.json';
import idCompetencyTemplate from './locales/id/competencyTemplate.json';
import idCompetencyTags from './locales/id/competencyTags.json';
import idCompetencyTeam from './locales/id/competencyTeam.json';
import idCompetencyApprovals from './locales/id/competencyApprovals.json';
import idActivityLog from './locales/id/activityLog.json';
import idLeaderboard from './locales/id/leaderboard.json';

export const LANGUAGE_STORAGE_KEY = 'lms_language';

const SUPPORTED_LANGUAGES = ['en', 'id'] as const;

const detectBrowserLanguage = (): 'en' | 'id' => {
    if (typeof navigator === 'undefined') return 'en';
    const browserLangs = navigator.languages && navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language];
    for (const lang of browserLangs) {
        const code = lang?.split('-')[0].toLowerCase();
        if ((SUPPORTED_LANGUAGES as readonly string[]).includes(code)) {
            return code as 'en' | 'id';
        }
    }
    return 'en';
};

const savedLanguage = typeof window !== 'undefined' ? localStorage.getItem(LANGUAGE_STORAGE_KEY) : null;

i18n
    .use(initReactI18next)
    .init({
        resources: {
            en: {
                common: enCommon,
                loginPage: enLogin,
                dashboardLayout: enDashboardLayout,
                dashboardHome: enDashboardHome,
                adminDashboard: enAdminDashboard,
                adminReadingLog: enAdminReadingLog,
                confirmationModal: enConfirmationModal,
                coursePlayer: enCoursePlayer,
                externalTraining: enExternalTraining,
                feedbackModal: enFeedbackModal,
                helpPage: enHelpPage,
                hrReportGenerator: enHRReportGenerator,
                idpPage: enIDPPage,
                incentiveManager: enIncentiveManager,
                learningReport: enLearningReport,
                lmsCalendar: enLMSCalendar,
                onlineModulesManager: enOnlineModulesManager,
                popupNotification: enPopupNotification,
                postTrainingEvaluationManager: enPostTrainingEvaluationManager,
                postTrainingEvaluationTeam: enPostTrainingEvaluationTeam,
                postTrainingEvaluationMine: enPostTrainingEvaluationMine,
                quizReportList: enQuizReportList,
                readingLogPage: enReadingLogPage,
                trainingExternalManager: enTrainingExternalManager,
                trainingInternalList: enTrainingInternalList,
                trainingPlan: enTrainingPlan,
                userManagement: enUserManagement,
                competencyTemplate: enCompetencyTemplate,
                competencyTags: enCompetencyTags,
                competencyTeam: enCompetencyTeam,
                competencyApprovals: enCompetencyApprovals,
                activityLog: enActivityLog,
                leaderboard: enLeaderboard,
            },
            id: {
                common: idCommon,
                loginPage: idLogin,
                dashboardLayout: idDashboardLayout,
                dashboardHome: idDashboardHome,
                adminDashboard: idAdminDashboard,
                adminReadingLog: idAdminReadingLog,
                confirmationModal: idConfirmationModal,
                coursePlayer: idCoursePlayer,
                externalTraining: idExternalTraining,
                feedbackModal: idFeedbackModal,
                helpPage: idHelpPage,
                hrReportGenerator: idHRReportGenerator,
                idpPage: idIDPPage,
                incentiveManager: idIncentiveManager,
                learningReport: idLearningReport,
                lmsCalendar: idLMSCalendar,
                onlineModulesManager: idOnlineModulesManager,
                popupNotification: idPopupNotification,
                postTrainingEvaluationManager: idPostTrainingEvaluationManager,
                postTrainingEvaluationTeam: idPostTrainingEvaluationTeam,
                postTrainingEvaluationMine: idPostTrainingEvaluationMine,
                quizReportList: idQuizReportList,
                readingLogPage: idReadingLogPage,
                trainingExternalManager: idTrainingExternalManager,
                trainingInternalList: idTrainingInternalList,
                trainingPlan: idTrainingPlan,
                userManagement: idUserManagement,
                competencyTemplate: idCompetencyTemplate,
                competencyTags: idCompetencyTags,
                competencyTeam: idCompetencyTeam,
                competencyApprovals: idCompetencyApprovals,
                activityLog: idActivityLog,
                leaderboard: idLeaderboard,
            },
        },
        lng: savedLanguage || detectBrowserLanguage(),
        fallbackLng: 'en',
        defaultNS: 'common',
        interpolation: {
            escapeValue: false,
        },
    });

export const setAppLanguage = (lang: 'en' | 'id') => {
    i18n.changeLanguage(lang);
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
};

export default i18n;
