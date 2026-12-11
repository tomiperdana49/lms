export interface ReadingLogEntry {
    id: number | string;
    title: string;
    category: string;
    link?: string;
    date: string;
    status?: string;
    location?: string;
    source?: string;
    userName?: string; // To track who read it
    review?: string;
    duration?: number;
    readingDuration?: number; // Calculated or stored duration
    startDate?: string;
    finishDate?: string;
    evidenceUrl?: string;
    returnEvidenceUrl?: string;
    hrApprovalStatus?: 'Pending' | 'Approved' | 'Rejected' | 'Draft' | 'Cancelled'; // New: HR verification
    incentiveAmount?: number; // New: Approved incentive amount
    rejectionReason?: string; // New: Reason for rejection
    employee_id?: string;
    approvedBy?: string;
    sn?: string;
    approvedAt?: string;
    plannedFinishDate?: string;
    cancelledAt?: string;
    cancelledBy?: string;
    claimedAt?: string;
}

export type Page = 'dashboard' | 'reading-log' | 'courses' | 'internal' | 'external' | 'external-approval' | 'pte-team' | 'pte-mine' | 'calendar' | 'users' | 'admin-logs' | 'admin-dashboard' | 'incentives' | 'learning-report' | 'employee-learning-report' | 'help' | 'idp' | 'competency-team' | 'competency-mine' | 'leaderboard';
export type Role = 'STAFF' | 'HR' | 'HR_ADMIN';
export type AdminView = 'users' | 'logs' | 'approval' | 'meetings' | 'courses' | 'assets' | 'employees';

export interface User {
    id?: number | string;
    name: string;
    email: string;
    role: Role;
    branch?: string;
    avatar?: string;
    employee_id?: string; // Linked SimAsset Employee ID
    employee_name?: string;
    isSupervisor?: boolean; // Dynamically computed if they have subordinates
    isIntern?: boolean; // status_join === 'Internship' - interns get no IDP or competency assessment
    jobLevel?: string | null; // employees.job_level, e.g. 'Staff', 'Manager'
    organization_name?: string;
    // Set while an HR account is signed in as this user (/api/auth/impersonate) - the HR account behind it.
    impersonator?: { id: number | string; name: string; email: string };
}

export interface TeamMember {
    employeeId: string;
    fullName: string;
    jobPosition: string;
    isSupervisor: boolean;
    // Only sent by /api/employees/directory: false when no competency applies to the position
    hasCompetencies?: boolean;
}

export interface Question {
    id: number;
    question: string;
    options: string[];
    correctAnswer: number; // Index
}

export interface Quiz {
    id: number;
    title: string;
    questions: Question[];
}

export interface Module {
    id: number;
    title: string;
    duration: string;
    videoType?: 'youtube' | 'local' | 'gdrive';
    videoId?: string;
    locked: boolean;
    completed?: boolean;
    quiz?: Quiz; // Post-test
    preQuiz?: Quiz; // Pre-test
}

export interface Course {
    id: number;
    title: string;
    description: string;
    duration: string;
    modulesCount: number;
    studentCount: number;
    completedCount?: number;
    progress: number;
    modules: Module[];
    assessment?: Quiz; // Final Post-test
    preAssessment?: Quiz; // Final Pre-test
    // Competency catalogue names the module develops (see CompetencyTagPicker).
    competencyTags?: string[];
    completedAt?: string | null;
    isAssessmentPassed?: boolean;
    preScore?: number | null;
}

export interface QuizResult {
    id: number;
    studentId: number;
    studentName: string;
    courseId: number;
    moduleId: number;
    meetingId?: number;
    meeting_id?: number;
    score: number;
    date: string;
    employee_id?: string;
    quizType?: 'PRE' | 'POST';
    quiz_type?: 'PRE' | 'POST';
    // Internal Training pre/post-test only, and only for attempts submitted since answers were stored.
    answers?: QuizAnswerReview[] | null;
}

// One question of a submitted quiz as the participant answered it - a snapshot, so it still reads
// correctly after the meeting's questions are edited.
export interface QuizAnswerReview {
    question: string;
    options: string[];
    selected: number | null;
    correctAnswer: number;
}

export interface TrainingRequest {
    id: number;
    employeeName: string;
    employeeRole: string;
    title: string;
    vendor: string;
    cost: number;
    date: string;
    status: 'PENDING_SUPERVISOR' | 'PENDING_HR' | 'APPROVED' | 'REJECTED';
    justification: string;
    priority: 'High' | 'Medium' | 'Low';
    location?: string;
    division?: string;
    rejectionReason?: string;
    additionalCost?: number;
    costTraining?: number;
    costTransport?: number;
    costAccommodation?: number;
    costOthers?: number;
    evidenceUrl?: string;
    userName?: string;
    submittedAt?: string;
    supervisorName?: string;
    hrName?: string;
    employee_id?: string;
    certificateExpiryDate?: string;
    originalCertificateExpiryDate?: string;
    incentiveReward?: number;
    incentivePaymentType?: string;
    renewalCertificateUrl?: string;
    attachmentUrl?: string;
    _original?: any;
}

export interface Meeting {
    id: number;
    title: string;
    date: string;
    time: string;
    type: 'Online' | 'Offline' | 'Hybrid';
    host: string;
    employee_id?: string; // Host Employee ID
    training_plan_id?: number | null; // Internal Training Plan this session realizes
    description: string;
    agenda?: string; // Legacy/Backend name for description
    location?: string;
    meetLink?: string;
    guests: {
        status: string;
        count: number;
        emails: string[];
        employee_ids?: string[];
    };
    costReport?: CostReport;
    pre_test_link?: string;
    material_link?: string;
    post_test_link?: string;
    feedback_link?: string;
    pre_test_data?: Quiz;
    post_test_data?: Quiz;
    feedback_data?: any;
    is_pre_test_active?: boolean | number;
    is_post_test_active?: boolean | number;
    is_feedback_active?: boolean | number;
    is_closed?: boolean | number;
    
    // Extended fields for reporting
    training_hours?: number;
    competency_type?: string;
    competency_name?: string;
    // Competency catalogue names this session develops (see CompetencyTagPicker).
    competency_tags?: string[];
    participation_type?: string;
    vendor?: string;
    training_gr_type?: string;  // ESG/HSE/Other
    esg_hse_other?: string;
    action_plan?: string;
    detail_participant_type?: string;
}

export interface CostReport {
    trainerIncentive: number;
    audienceFee?: number; // New cost per audience member
    snackCost: number;
    lunchCost: number;
    otherCost: number;
    participantsCount: number; // Actual attendance
    attendees?: string[]; // List of emails of attendees
    attendee_ids?: string[]; // List of employee_ids of attendees
    participationType?: 'Targeted Participants' | 'Self Registered'; // Deprecated: Replaced by per-participant mapping
    participationTypesByEmployee?: Record<string, 'Targeted Participants' | 'Self Registered'>; // New: Participation type per employee (key = employee_id or email)
    isFinalized: boolean;
    isPaid?: boolean;
    evidenceLink?: string; // Link to drive/materials
    trainingPhotos?: string; // New: Uploaded training photos URL
}

export interface Incentive {
    id: number;
    courseName: string;
    employeeName: string;
    startDate: string;
    endDate: string;
    status: 'Active' | 'Expired' | 'Pending' | 'Denied' | 'Canceled' | 'Paid';
    reward: string;
    requesterName?: string;
    description?: string;
    evidenceUrl?: string; // Certificate photo
    paymentType?: 'One-Time' | 'Recurring'; // New: Payment frequency
    approvedDate?: string;
    employee_id?: string;
}

export interface CompetencyTemplate {
    id: number;
    competencyType: string;
    position: string;
    competencyName: string;
    operationalDefinition: string;
    standardLevelIndicator: string;
    jdReference: string;
    standardScore?: number | null;
    createdAt?: string;
    updatedAt?: string;
}

export interface CompetencyStandardOverride {
    position: string;
    competencyType: string;
    competencyName: string;
    standardScore: number;
}

export interface CompetencyChangeRequest {
    id: number;
    requesterId: string;
    position: string;
    action: 'ADD' | 'EDIT' | 'DELETE' | 'STANDARD_OVERRIDE';
    competencyType: string;
    competencyName: string;
    targetTemplateId: number | null;
    payload: Record<string, unknown> | null;
    previous: Record<string, unknown> | null;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    reviewedBy: string | null;
    reviewedAt: string | null;
    rejectionReason: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface Employee {
    id: number;
    id_employee: string;
    branch_id: string;
    full_name: string;
    name?: string; // Compatibility field
    job_position: string;
    email: string;
    mobile_phone: string;
    photo_profile: string;
    job_level: string;
    organization_name: string;
    status_join: string;
    join_date?: string;
    branch_name?: string;
    active_status?: string;

    // Extended fields for reporting
    company_group?: string;
    company?: string;
    band?: string;
    directorate?: string;
    department?: string;
    lob?: string;
    division_type_mapping?: string;
    age?: number | string;
    age_group?: string;
    gender?: string;
    id_report_to?: string;
}

export interface Asset {
    id: number;
    asset_uuid: string;
    sub_category_id: number;
    name: string;
    description: string;
    model: string;
    price: number;
    user: string; // The assigned user name/id string in assets table
    purchase_date: string;
    status: 'active' | 'in repair' | 'disposed';
    code: string;
    image_path: string;
    brand: string;
    category_name?: string; // Joined
    sub_category_name?: string; // Joined
}

export interface ExternalTrainingRequest {
    id: number;
    // Competency catalogue names the training develops (see CompetencyTagPicker).
    competency_tags?: string[];
    employee_id?: string;
    employee_name?: string;
    category?: string;
    title?: string;
    start_date?: string;
    end_date?: string;
    status?: string;
    registration_fee?: number;
    travel_flight_cost?: number;
    accommodation_cost?: number;
    miscellaneous_cost?: number;
    payment_method?: string;
    attachment_link?: string;
    approved_by?: string;
    hr_name?: string;
    incentive_reward?: number;
    incentive_payment_type?: string;
    created_at?: string;
    updated_at?: string;
    certificate_link?: string;
    certificate_expiry_date?: string;
    original_certificate_expiry_date?: string;
    renewal_certificate_link?: string;
    vendor?: string;
    location?: string;
    leader_name?: string;
    rejection_reason?: string;
    training_gr_type?: string;
    participation_type?: string;
    learning_hours?: number;
    cc_employee_ids?: string[];
    approval_note?: string;
    budget_notice_message?: string | null;
}

export interface IDPActionItem {
    id: number;
    idp_id: number;
    action_description: string;
    target_time?: string;
    is_mandatory: number; // 0 | 1
    is_completed: number; // 0 | 1
    notes?: string;
    sort_order: number;
}

export interface IDPReview {
    id: number;
    idp_id: number;
    review_date: string;
    supervisor_note: string;
    reviewed_by?: string;
    hr_verification_date?: string;
    hr_note?: string;
    hr_verified_by?: string;
    created_at?: string;
}

export interface IDPLearningProgress {
    totalJam: number;
    target: number;
}

export interface IDPPlan {
    id: number;
    employee_id: string;
    employee_name?: string;
    job_position?: string;
    department?: string;
    supervisor_name?: string;
    period_year: number;
    join_date_label?: string;
    achievements?: string;
    career_goal?: string;
    existing_skills?: string;
    development_area?: string;
    status: 'Draft' | 'Pending' | 'Approved' | 'Rejected';
    created_by_date?: string;
    approved_date?: string;
    approved_by?: string;
    rejection_reason?: string;
    hr_note?: string;
    hr_note_by?: string;
    // Set only on plans created through the Excel bulk import - who imported it, and when.
    imported_by?: string | null;
    imported_at?: string | null;
    // Present only on the HR list endpoint (GET /api/idp/all) — comma-separated "YYYY-MM" values for
    // every calendar month that has at least one supervisor review logged against this plan.
    reviewed_year_months?: string;
    // SimAsset join date (raw, e.g. "2026-04-26") - the monthly review strip starts no earlier than this.
    employee_join_date?: string | null;
    // List endpoints only: how often the plan is reviewed, in months (1, 2 or 3) - set by HR per unit.
    // Periods follow the calendar (2 = Jan-Feb, Mar-Apr, ...); one review in a period covers it.
    review_cadence_months?: number;
    // HR list only: the employee is marked Resign, so the plan is archived (read-only). MySQL sends 0/1.
    is_archived?: number | boolean;
    employee_resign_date?: string | null;
    created_at?: string;
    updated_at?: string;
    // Present only on the single-plan detail endpoint (GET /api/idp/:id)
    action_items?: IDPActionItem[];
    reviews?: IDPReview[];
    learningProgress?: IDPLearningProgress;
}
