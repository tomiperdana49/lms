import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '../.env') });

// --- LMS POOL ---
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'lms_db',
    multipleStatements: true,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// --- SIMASSET POOL (Unified to same DB) ---
export const simAssetPool = pool;

export const initDB = async () => {
    try {
        const connection = await pool.getConnection();
        const dbName = process.env.DB_NAME || 'lms_db';

        // 1. Create DB if not exists (Safe check)
        await connection.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
        await connection.query(`USE \`${dbName}\``);
        console.log(`Using database: ${dbName}`);

        // 2. Create Tables from Schema
        const schemaPath = path.join(__dirname, 'schema.sql');
        const schema = fs.readFileSync(schemaPath, 'utf8');
        await connection.query(schema);
        console.log('Tables initialized successfully.');

        // Migration: Add video columns if they don't exist
        try {
            await connection.query("ALTER TABLE course_modules ADD COLUMN video_id VARCHAR(255)");
            console.log("Added video_id column.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE course_modules ADD COLUMN video_type VARCHAR(50) DEFAULT 'youtube'");
            console.log("Added video_type column.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE course_modules ADD COLUMN quiz_data JSON");
            console.log("Added quiz_data column to course_modules.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE course_modules ADD COLUMN pre_quiz_data JSON");
            console.log("Added pre_quiz_data column to course_modules.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE courses ADD COLUMN entry_pre_test_data JSON");
            console.log("Added entry_pre_test_data column to courses.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE courses ADD COLUMN pre_assessment_data JSON");
            console.log("Added pre_assessment_data column to courses.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE courses MODIFY COLUMN duration VARCHAR(50)");
            console.log("Modified courses.duration to VARCHAR(50).");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE courses ADD COLUMN assessment_data JSON");
            console.log("Added assessment_data column to courses.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN link VARCHAR(255)");
            console.log("Added link column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN approved_by VARCHAR(255)");
            console.log("Added approved_by column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN sn VARCHAR(255)");
            console.log("Added sn column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN approved_at DATETIME");
            console.log("Added approved_at column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN planned_finish_date DATETIME");
            console.log("Added planned_finish_date column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN location VARCHAR(100)");
            console.log("Added location column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN source VARCHAR(100)");
            console.log("Added source column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN cancelled_at DATETIME");
            console.log("Added cancelled_at column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN cancelled_by VARCHAR(255)");
            console.log("Added cancelled_by column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add unique constraint to prevent duplicate syncs
        try {
            await connection.query(`
                DELETE l1 FROM reading_logs l1
                INNER JOIN reading_logs l2 
                WHERE l1.id < l2.id 
                AND l1.source = l2.source 
                AND l1.employee_id = l2.employee_id 
                AND l1.sn = l2.sn 
                AND DATE(l1.start_date) = DATE(l2.start_date)
                AND l1.source = 'SIMAS'
            `);
            await connection.query("ALTER TABLE reading_logs ADD UNIQUE KEY unique_simas_loan (source, employee_id, sn, start_date)");
            console.log("Added unique_simas_loan constraint.");
        } catch (e) { /* Ignore if exists or precision issues */ }

        try {
            await connection.query("UPDATE reading_logs SET planned_finish_date = finish_date WHERE planned_finish_date IS NULL AND finish_date IS NOT NULL");
            console.log("Migrated NULL planned_finish_date to match finish_date.");
        } catch (e) { /* Ignore */ }

        // Standardize employee_id across all tables
        const trackingTables = ['reading_logs', 'training_requests', 'quiz_results', 'progress', 'incentives', 'meetings'];
        for (const table of trackingTables) {
            try {
                await connection.query(`ALTER TABLE ${table} ADD COLUMN employee_id VARCHAR(50)`);
                console.log(`Added employee_id column to ${table}.`);
            } catch (e) { /* Ignore if exists */ }
        }

        try {
            await connection.query("ALTER TABLE quiz_results ADD COLUMN quiz_type VARCHAR(20) DEFAULT 'POST'");
            console.log("Added quiz_type column to quiz_results.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE quiz_results ADD COLUMN meeting_id INT");
            console.log("Added meeting_id column to quiz_results.");
        } catch (e) { /* Ignore if exists */ }

        try {
            // Per-question snapshot of what the participant picked (question, options, selected,
            // correctAnswer) so they can review a submitted Internal Training pre/post-test later -
            // a snapshot rather than just indices, since the meeting's questions can be edited after.
            await connection.query("ALTER TABLE quiz_results ADD COLUMN answers_json LONGTEXT NULL");
            console.log("Added answers_json column to quiz_results.");
        } catch (e) { /* Ignore if exists */ }

        try {
            // Nusawork's note API returns { data: { id_group } } on success - stored here against the
            // completing quiz_results row so a future update/delete of that note can reference it.
            await connection.query("ALTER TABLE quiz_results ADD COLUMN nusawork_id_group INT");
            console.log("Added nusawork_id_group column to quiz_results.");
        } catch (e) { /* Ignore if exists */ }

        try {
            // Tracks the Nusawork note id_group per (meeting, employee) for Internal Training - kept
            // separate from quiz_results since attendance/payment isn't tied to taking a quiz.
            await connection.query(`
                CREATE TABLE IF NOT EXISTS nusawork_training_notes (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    meeting_id INT NOT NULL,
                    employee_id VARCHAR(50) NOT NULL,
                    id_group INT NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_meeting_employee (meeting_id, employee_id)
                )
            `);
            console.log("Verified nusawork_training_notes table exists.");
        } catch (e) { console.error("Failed to create nusawork_training_notes:", e.message); }

        try {
            // External Training is one row per employee already, so the Nusawork note reference is
            // stored directly on the row instead of a separate tracking table.
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN nusawork_id_group INT");
            console.log("Added nusawork_id_group column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            // Reading Log is also one row per employee per book, same reasoning as External Training.
            await connection.query("ALTER TABLE reading_logs ADD COLUMN nusawork_id_group INT");
            console.log("Added nusawork_id_group column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            // SIMAS's own key for a loan. Unlike sn (the book's asset code) it doesn't change when
            // SIMAS relabels the book, which is what let a relabeled loan sync in a second time.
            await connection.query("ALTER TABLE reading_logs ADD COLUMN simas_loan_id VARCHAR(64)");
            console.log("Added simas_loan_id column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN type VARCHAR(50) DEFAULT 'Offline'");
            console.log("Added type column to meetings.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN meetLink VARCHAR(255)");
            console.log("Added meetLink column to meetings.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN host VARCHAR(255)");
            console.log("Added host column to meetings.");

            await connection.query("ALTER TABLE meetings ADD COLUMN pre_test_link VARCHAR(500)");
            await connection.query("ALTER TABLE meetings ADD COLUMN material_link VARCHAR(500)");
            await connection.query("ALTER TABLE meetings ADD COLUMN post_test_link VARCHAR(500)");
            await connection.query("ALTER TABLE meetings ADD COLUMN feedback_link VARCHAR(500)");
            console.log("Added training resource columns to meetings.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN pre_test_data JSON");
            await connection.query("ALTER TABLE meetings ADD COLUMN post_test_data JSON");
            await connection.query("ALTER TABLE meetings ADD COLUMN feedback_data JSON");
            console.log("Added quiz and feedback data columns to meetings.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN deleted_at DATETIME DEFAULT NULL");
            console.log("Added deleted_at column to meetings.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN location VARCHAR(100)");
            console.log("Added location column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE reading_logs ADD COLUMN source VARCHAR(100)");
            console.log("Added source column to reading_logs.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add course_feedback table
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS course_feedback (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    user_id VARCHAR(50),
                    employee_id VARCHAR(50),
                    course_id INT,
                    meeting_id INT,
                    feedback_data JSON,
                    submitted_at DATETIME,
                    UNIQUE KEY unique_course_feedback (user_id, course_id),
                    UNIQUE KEY unique_meeting_feedback (user_id, meeting_id)
                )
            `);
            console.log("Verified course_feedback table exists.");
        } catch (e) {
            console.error("Error creating course_feedback table:", e);
        }

        try {
            await connection.query("ALTER TABLE course_feedback ADD COLUMN is_imported TINYINT DEFAULT 0");
            console.log("Added is_imported column to course_feedback.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Post Training Evaluation - a Likert-scale evaluation form template. Not yet
        // tied to any Internal Training meeting/attendee flow (meeting_id kept nullable for now so
        // that link can be added later without another migration).
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS post_training_evaluation_forms (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    meeting_id INT NULL,
                    category VARCHAR(100),
                    created_by VARCHAR(255),
                    title VARCHAR(255) NOT NULL,
                    description TEXT,
                    scale_min_label VARCHAR(255),
                    scale_max_label VARCHAR(255),
                    status ENUM('DRAFT','PUBLISHED') NOT NULL DEFAULT 'DRAFT',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    deleted_at DATETIME NULL
                )
            `);
            console.log("Verified post_training_evaluation_forms table exists.");
        } catch (e) {
            console.error("Error creating post_training_evaluation_forms table:", e);
        }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_forms MODIFY COLUMN meeting_id INT NULL");
            console.log("Made meeting_id nullable on post_training_evaluation_forms.");
        } catch (e) { /* Ignore if already nullable */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_forms ADD COLUMN category VARCHAR(100)");
            console.log("Added category column to post_training_evaluation_forms.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_forms ADD COLUMN created_by VARCHAR(255)");
            console.log("Added created_by column to post_training_evaluation_forms.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_forms ADD COLUMN description TEXT");
            console.log("Added description column to post_training_evaluation_forms.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS post_training_evaluation_questions (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    form_id INT NOT NULL,
                    order_index INT NOT NULL,
                    type ENUM('SCALE','TEXT') NOT NULL DEFAULT 'SCALE',
                    competency_label VARCHAR(255),
                    question_text TEXT NOT NULL
                )
            `);
            console.log("Verified post_training_evaluation_questions table exists.");
        } catch (e) {
            console.error("Error creating post_training_evaluation_questions table:", e);
        }

        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS post_training_evaluation_responses (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    form_id INT NOT NULL,
                    meeting_id INT NULL,
                    evaluatee_employee_id VARCHAR(50) NOT NULL,
                    evaluator_employee_id VARCHAR(50) NOT NULL,
                    answers JSON NOT NULL,
                    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_form_meeting_evaluatee (form_id, meeting_id, evaluatee_employee_id)
                )
            `);
            console.log("Verified post_training_evaluation_responses table exists.");
        } catch (e) {
            console.error("Error creating post_training_evaluation_responses table:", e);
        }

        // MIGRATION: a PTE form template can be reused across multiple meetings, but the response
        // table used to only key on (form_id, evaluatee_employee_id) - evaluating the same person
        // a second time under a reused template silently overwrote their first meeting's answers.
        // meeting_id makes each meeting's response independent; server.js backfills existing rows'
        // meeting_id once query()/getFormMeetings() are available (see backfillPteResponseMeetingIds).
        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses ADD COLUMN meeting_id INT NULL AFTER form_id");
            console.log("Added meeting_id column to post_training_evaluation_responses.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses DROP INDEX unique_form_evaluatee");
            console.log("Dropped old unique_form_evaluatee index on post_training_evaluation_responses.");
        } catch (e) { /* Ignore if already dropped/never existed */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses ADD UNIQUE KEY unique_form_meeting_evaluatee (form_id, meeting_id, evaluatee_employee_id)");
            console.log("Added unique_form_meeting_evaluatee index on post_training_evaluation_responses.");
        } catch (e) { /* Ignore if already exists */ }

        // Only succeeds once every row has been backfilled with a real meeting_id (see server.js) -
        // fails harmlessly on earlier runs while NULLs still remain, and locks the column down once
        // the backfill has caught up.
        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses MODIFY COLUMN meeting_id INT NOT NULL");
            console.log("Made meeting_id required on post_training_evaluation_responses.");
        } catch (e) { /* Ignore until backfill has filled every row */ }

        // A meeting picks one existing Post Training Evaluation template to use (the same template
        // can be reused across many meetings, so this lives on meetings, not on the form). The
        // linked form is auto-published when the meeting is marked Paid - see PUT /api/meetings/:id.
        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN pte_form_id INT NULL");
            console.log("Added pte_form_id column to meetings.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: post_training_evaluation_responses gains a second, mutually-exclusive context
        // column so an External Training request can also be evaluated (not just a meeting). This
        // un-does the "meeting_id NOT NULL" tightening above - an external-training response has no
        // meeting, so meeting_id must be allowed to stay NULL again. Enforced in the /respond route:
        // a response row has exactly one of meeting_id / external_training_request_id set, never both.
        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses MODIFY COLUMN meeting_id INT NULL");
            console.log("Relaxed meeting_id back to nullable on post_training_evaluation_responses.");
        } catch (e) { /* Ignore if already nullable */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses ADD COLUMN external_training_request_id INT NULL AFTER meeting_id");
            console.log("Added external_training_request_id column to post_training_evaluation_responses.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE post_training_evaluation_responses ADD UNIQUE KEY unique_form_ext_evaluatee (form_id, external_training_request_id, evaluatee_employee_id)");
            console.log("Added unique_form_ext_evaluatee index on post_training_evaluation_responses.");
        } catch (e) { /* Ignore if already exists */ }

        // MIGRATION: Add external_training_requests table
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS external_training_requests (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    employee_id VARCHAR(50),
                    employee_name VARCHAR(255),
                    category VARCHAR(50),
                    title VARCHAR(255),
                    vendor VARCHAR(255),
                    location VARCHAR(255),
                    start_date DATE,
                    end_date DATE,
                    status VARCHAR(50) DEFAULT 'Pending',
                    registration_fee DECIMAL(15,2) DEFAULT 0,
                    travel_flight_cost DECIMAL(15,2) DEFAULT 0,
                    accommodation_cost DECIMAL(15,2) DEFAULT 0,
                    miscellaneous_cost DECIMAL(15,2) DEFAULT 0,
                    payment_method VARCHAR(50),
                    attachment_link VARCHAR(500),
                    approved_by VARCHAR(255),
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
            `);
            console.log("Verified external_training_requests table exists.");
        } catch (e) {
            console.error("Error creating external_training_requests table:", e);
        }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN certificate_link VARCHAR(500)");
            console.log("Added certificate_link column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN certificate_expiry_date DATE");
            console.log("Added certificate_expiry_date column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests MODIFY COLUMN start_date DATETIME");
            await connection.query("ALTER TABLE external_training_requests MODIFY COLUMN end_date DATETIME");
            console.log("Widened external_training_requests start_date/end_date to DATETIME.");
        } catch (e) { /* Ignore if already widened */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN certification_result VARCHAR(20)");
            console.log("Added certification_result column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN incentive_reward DECIMAL(15,2)");
            console.log("Added incentive_reward column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN incentive_payment_type VARCHAR(20)");
            console.log("Added incentive_payment_type column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN renewal_certificate_link VARCHAR(500)");
            console.log("Added renewal_certificate_link column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // Frozen at first approval so it survives later renewals; certificate_expiry_date keeps tracking the current/latest expiry.
        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN original_certificate_expiry_date DATE");
            console.log("Added original_certificate_expiry_date column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN hr_name VARCHAR(255)");
            console.log("Added hr_name column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN training_gr_type VARCHAR(20)");
            console.log("Added training_gr_type column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN participation_type VARCHAR(30)");
            console.log("Added participation_type column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN learning_hours DECIMAL(6,2)");
            console.log("Added learning_hours column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN deleted_at DATETIME DEFAULT NULL");
            console.log("Added deleted_at column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: CC recipients (JSON array of employee_id strings) the requester picks when
        // submitting - notified if the leader's approval ends up drawing on the team budget.
        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN cc_employee_ids TEXT");
            console.log("Added cc_employee_ids column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: The leader's optional free-text note on why they approved a request.
        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN approval_note TEXT");
            console.log("Added approval_note column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Set once, at approval time, when this request pushed the employee over their
        // per-person annual learning budget - holds the exact CC notification text so it never needs
        // recomputing (org chart facts like organization_name can drift after the fact). NULL means
        // this request never triggered the over-budget notice.
        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN budget_notice_message TEXT");
            console.log("Added budget_notice_message column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: HR picks one existing Post Training Evaluation template to use (same role as
        // meetings.pte_form_id above - the same template can be reused across many requests). The
        // linked form is auto-published once the request is HR-processed - see POST
        // /api/external-training/hr-process.
        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN pte_form_id INT NULL");
            console.log("Added pte_form_id column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add internal_certificates table (issued internal training certificates)
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS internal_certificates (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    meeting_id INT NOT NULL,
                    employee_id VARCHAR(50),
                    employee_name VARCHAR(255) NOT NULL,
                    training_title VARCHAR(255) NOT NULL,
                    training_date DATE,
                    cert_no VARCHAR(100),
                    serial VARCHAR(20) UNIQUE NOT NULL,
                    issued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_internal_cert (meeting_id, employee_id)
                )
            `);
            console.log("Verified internal_certificates table exists.");
        } catch (e) {
            console.error("Error creating internal_certificates table:", e);
        }

        // MIGRATION: Add role column to internal_certificates (distinguishes host vs participant certs)
        try {
            const [roleCol] = await connection.query(
                "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'internal_certificates' AND COLUMN_NAME = 'role'"
            );
            if (roleCol.length === 0) {
                await connection.query("ALTER TABLE internal_certificates ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'participant'");
                await connection.query("ALTER TABLE internal_certificates DROP INDEX unique_internal_cert");
                await connection.query("ALTER TABLE internal_certificates ADD UNIQUE KEY unique_internal_cert (meeting_id, employee_id, role)");
                console.log("Added role column to internal_certificates and widened unique key.");
            }
        } catch (e) {
            console.error("Error adding role column to internal_certificates:", e);
        }

        // MIGRATION: Add online_certificates table (issued online-module certificates)
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS online_certificates (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    course_id INT NOT NULL,
                    user_id VARCHAR(50) NOT NULL,
                    employee_id VARCHAR(50),
                    employee_name VARCHAR(255) NOT NULL,
                    course_title VARCHAR(255) NOT NULL,
                    completion_date DATE,
                    cert_no VARCHAR(100),
                    serial VARCHAR(20) UNIQUE NOT NULL,
                    issued_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_online_cert (course_id, user_id)
                )
            `);
            console.log("Verified online_certificates table exists.");
        } catch (e) {
            console.error("Error creating online_certificates table:", e);
        }

        try {
            await connection.query("ALTER TABLE internal_certificates ADD COLUMN branch VARCHAR(100)");
            console.log("Added branch column to internal_certificates.");
        } catch (e) { /* Ignore if exists */ }

        try {
            await connection.query("ALTER TABLE online_certificates ADD COLUMN branch VARCHAR(100)");
            console.log("Added branch column to online_certificates.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add idp_plans table (Individual Development Plan)
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS idp_plans (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    employee_id VARCHAR(50) NOT NULL,
                    employee_name VARCHAR(255),
                    job_position VARCHAR(255),
                    department VARCHAR(255),
                    supervisor_name VARCHAR(255),
                    period_year INT NOT NULL,
                    join_date_label VARCHAR(255),
                    achievements TEXT,
                    career_goal TEXT,
                    existing_skills TEXT,
                    development_area TEXT,
                    status VARCHAR(20) DEFAULT 'Draft',
                    created_by_date DATE,
                    approved_date DATE,
                    approved_by VARCHAR(255),
                    rejection_reason TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_employee_period (employee_id, period_year)
                )
            `);
            console.log("Verified idp_plans table exists.");
        } catch (e) {
            console.error("Error creating idp_plans table:", e);
        }

        // MIGRATION: Add idp_action_items table (development action checklist rows within an IDP)
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS idp_action_items (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    idp_id INT NOT NULL,
                    action_description TEXT,
                    target_time VARCHAR(100),
                    is_mandatory TINYINT DEFAULT 0,
                    is_completed TINYINT DEFAULT 0,
                    notes TEXT,
                    sort_order INT DEFAULT 0,
                    FOREIGN KEY (idp_id) REFERENCES idp_plans(id) ON DELETE CASCADE
                )
            `);
            console.log("Verified idp_action_items table exists.");
        } catch (e) {
            console.error("Error creating idp_action_items table:", e);
        }

        // MIGRATION: Add idp_reviews table (periodic 1-on-1 review notes + HR verification, per IDP)
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS idp_reviews (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    idp_id INT NOT NULL,
                    review_date DATE,
                    supervisor_note TEXT,
                    reviewed_by VARCHAR(255),
                    hr_verification_date DATE,
                    hr_note TEXT,
                    hr_verified_by VARCHAR(255),
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (idp_id) REFERENCES idp_plans(id) ON DELETE CASCADE
                )
            `);
            console.log("Verified idp_reviews table exists.");
        } catch (e) {
            console.error("Error creating idp_reviews table:", e);
        }

        // How often (in months: 1, 2 or 3) leaders must review the IDPs of a unit (employees'
        // organization_name), set by HR. A unit with no row here is reviewed every month. Periods
        // follow the calendar: every 2 months = Jan-Feb, Mar-Apr, ...; every 3 months = quarters.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS idp_review_cadences (
                    organization_name VARCHAR(255) NOT NULL PRIMARY KEY,
                    months TINYINT NOT NULL,
                    updated_by VARCHAR(255),
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
            `);
            console.log("Verified idp_review_cadences table exists.");
        } catch (e) {
            console.error("Error creating idp_review_cadences table:", e);
        }

        // Internal Training Plan (Learning Plan): what HR plans to run - program, trainers, category,
        // target audience rule, period and planned sessions per month. Sessions (meetings) link to a
        // plan via meetings.training_plan_id; realization and participant completion are computed
        // from those sessions, never stored. See TRAINING PLAN in server.js.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS training_plans (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    title VARCHAR(255) NOT NULL,
                    trainers_json TEXT,
                    competency_type VARCHAR(100),
                    branches_json TEXT,
                    target_label VARCHAR(255),
                    audience_json LONGTEXT,
                    schedule_note VARCHAR(500),
                    period_start DATE NOT NULL,
                    period_end DATE NOT NULL,
                    schedule_rules_json TEXT,
                    monthly_targets_json TEXT,
                    excluded_sessions_json TEXT,
                    prior_completions_json TEXT,
                    created_by VARCHAR(255),
                    updated_by VARCHAR(255),
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    deleted_at DATETIME NULL
                ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
            `);
            console.log("Verified training_plans table exists.");
        } catch (e) {
            console.error("Error creating training_plans table:", e);
        }
        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN training_plan_id INT NULL");
            await connection.query("ALTER TABLE meetings ADD INDEX idx_meetings_training_plan (training_plan_id)");
            console.log("Added training_plan_id column to meetings.");
        } catch (e) { /* Ignore if exists */ }
        // Schedule pattern the planned sessions per month are computed from (see TRAINING PLAN).
        try {
            await connection.query("ALTER TABLE training_plans ADD COLUMN schedule_rules_json TEXT NULL AFTER period_end");
            console.log("Added schedule_rules_json column to training_plans.");
        } catch (e) { /* Ignore if exists */ }
        // Sessions HR unlinked from a plan by hand - never auto-linked back when the plan is saved.
        try {
            await connection.query("ALTER TABLE training_plans ADD COLUMN excluded_sessions_json TEXT NULL");
            console.log("Added excluded_sessions_json column to training_plans.");
        } catch (e) { /* Ignore if exists */ }
        // Branches a plan runs for (empty = every branch); limits its target audience.
        try {
            await connection.query("ALTER TABLE training_plans ADD COLUMN branches_json TEXT NULL AFTER competency_type");
            console.log("Added branches_json column to training_plans.");
        } catch (e) { /* Ignore if exists */ }
        // Employees HR marked as having attended before the LMS recorded it: { id_employee: note }.
        try {
            await connection.query("ALTER TABLE training_plans ADD COLUMN prior_completions_json TEXT NULL");
            console.log("Added prior_completions_json column to training_plans.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: When a meeting was closed / an external training request was Processed - the
        // start of the leader's 30-day window to fill in its Post Training Evaluation (see
        // runPteReminders in server.js). Rows already closed/Processed when the column is first added
        // have no known date, so they start counting from now (deploy) - this backfill only runs in
        // the same step that adds the column, never again.
        try {
            await connection.query("ALTER TABLE meetings ADD COLUMN closed_at DATETIME NULL");
            await connection.query("UPDATE meetings SET closed_at = NOW() WHERE is_closed = 1");
            console.log("Added closed_at column to meetings.");
        } catch (e) { /* Ignore if exists */ }
        try {
            await connection.query("ALTER TABLE external_training_requests ADD COLUMN processed_at DATETIME NULL");
            await connection.query("UPDATE external_training_requests SET processed_at = NOW() WHERE status = 'Processed'");
            console.log("Added processed_at column to external_training_requests.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add general_ticket_logs - one row per IS5 general ticket the LMS tried to send
        // (every flow, see createGeneralTicket in server.js): what was sent, to whom, and what IS5
        // answered - including failures, so a missing ticket can be traced without server logs.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS general_ticket_logs (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    kind VARCHAR(50) NOT NULL,
                    reference VARCHAR(100),
                    ticket_pic VARCHAR(50),
                    ticket_id VARCHAR(100),
                    subject VARCHAR(500),
                    request_body TEXT,
                    status ENUM('SUCCESS','FAILED') NOT NULL,
                    http_status INT,
                    response_body TEXT,
                    error_message TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_general_ticket_logs_kind (kind, created_at),
                    INDEX idx_general_ticket_logs_pic (ticket_pic, created_at)
                )
            `);
            console.log("Verified general_ticket_logs table exists.");
        } catch (e) {
            console.error("Error creating general_ticket_logs table:", e);
        }
        // MIGRATION: ticket_id - the ticket number IS5 returns, pulled out of response_body (see
        // extractGeneralTicketId in server.js) so a log row can be matched to its IS5 ticket.
        try {
            await connection.query("ALTER TABLE general_ticket_logs ADD COLUMN ticket_id VARCHAR(100) AFTER ticket_pic");
            await connection.query("ALTER TABLE general_ticket_logs ADD INDEX idx_general_ticket_logs_ticket (ticket_id)");
            console.log("Added ticket_id column to general_ticket_logs.");
        } catch (e) { /* Ignore if exists */ }
        // MIGRATION: task_closed_at / task_close_note - when the LMS marked a Nusawork task done
        // (closeCompletedNusaworkTasks in server.js) and why, so a closed task is never sent again.
        try {
            await connection.query("ALTER TABLE general_ticket_logs ADD COLUMN task_closed_at DATETIME NULL AFTER error_message");
            await connection.query("ALTER TABLE general_ticket_logs ADD COLUMN task_close_note VARCHAR(500) NULL AFTER task_closed_at");
            console.log("Added task_closed_at/task_close_note columns to general_ticket_logs.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add general_ticket_reminders - records every scheduled IS5 general-ticket reminder
        // (IDP monthly review, competency quarterly assessment) per recipient per period. The unique
        // key is what keeps restarts and the hourly check from sending the same reminder twice.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS general_ticket_reminders (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    kind VARCHAR(50) NOT NULL,
                    recipient_employee_id VARCHAR(50) NOT NULL,
                    period VARCHAR(20) NOT NULL,
                    ref_ids TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_reminder (kind, recipient_employee_id, period)
                )
            `);
            console.log("Verified general_ticket_reminders table exists.");
        } catch (e) {
            console.error("Error creating general_ticket_reminders table:", e);
        }

        // One row per LMS notification email sent (or failed), so HR can check whether someone got it.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS email_notification_logs (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    kind VARCHAR(60) NOT NULL,
                    recipient_email VARCHAR(255) NOT NULL,
                    subject VARCHAR(255) NOT NULL,
                    status ENUM('SENT', 'FAILED') NOT NULL,
                    error_message TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_email_notification_logs_created (created_at)
                )
            `);
        } catch (e) {
            console.error("Error creating email_notification_logs table:", e);
        }

        // MIGRATION: Widen general_ticket_reminders.period - per-record reminders (Nusawork tasks for a
        // SIMAS loan "loan:<uuid>" or an external training request) use longer keys than a month/quarter.
        try {
            const [periodCol] = await connection.query(
                "SELECT CHARACTER_MAXIMUM_LENGTH AS len FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'general_ticket_reminders' AND COLUMN_NAME = 'period'"
            );
            if (periodCol.length > 0 && periodCol[0].len < 100) {
                await connection.query("ALTER TABLE general_ticket_reminders MODIFY period VARCHAR(100) NOT NULL");
                console.log("Widened general_ticket_reminders.period to VARCHAR(100).");
            }
        } catch (e) {
            console.error("Error widening general_ticket_reminders.period:", e);
        }

        // MIGRATION: Add hr_note to idp_plans — general HR feedback on what's missing/needs adding,
        // independent of the approve/reject decision.
        try {
            await connection.query("ALTER TABLE idp_plans ADD COLUMN hr_note TEXT");
            console.log("Added hr_note column to idp_plans.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add hr_note_by — the name of the HR person who left hr_note, so the note shown
        // to the employee/supervisor is attributed instead of appearing to come from "HR" anonymously.
        try {
            await connection.query("ALTER TABLE idp_plans ADD COLUMN hr_note_by VARCHAR(255)");
            console.log("Added hr_note_by column to idp_plans.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add imported_by / imported_at — who created the plan through the Excel bulk import
        // (POST /api/idp/bulk-import), shown on the IDP card. NULL for plans created in the app.
        try {
            await connection.query("ALTER TABLE idp_plans ADD COLUMN imported_by VARCHAR(255) NULL, ADD COLUMN imported_at DATETIME NULL");
            console.log("Added imported_by/imported_at columns to idp_plans.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Add the supervisor's final approval columns to idp_plans — the closing step of
        // the IDP cycle, done by the direct supervisor after HR's initial approval and the year's
        // monthly reviews. Separate from approved_by/approved_date, which record HR's approval.
        try {
            await connection.query("ALTER TABLE idp_plans ADD COLUMN supervisor_approved_by VARCHAR(255)");
            console.log("Added supervisor_approved_by column to idp_plans.");
        } catch (e) { /* Ignore if exists */ }
        try {
            await connection.query("ALTER TABLE idp_plans ADD COLUMN supervisor_approved_date DATE");
            console.log("Added supervisor_approved_date column to idp_plans.");
        } catch (e) { /* Ignore if exists */ }

        // MIGRATION: Remove SUPERVISOR from users.role — supervisor status is now determined
        // dynamically via checkIsSupervisor() against the SIMAS org chart, not stored on the user.
        try {
            await connection.query("UPDATE users SET role = 'STAFF' WHERE role = 'SUPERVISOR'");
            await connection.query("ALTER TABLE users MODIFY COLUMN role ENUM('STAFF', 'HR') NOT NULL");
            console.log("Removed SUPERVISOR from users.role enum.");
        } catch (e) { /* Ignore if already migrated */ }

        // Competency dictionary maintained by HR under Admin > Settings > Template Kompetensi.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS competency_templates (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    jenis_kompetensi VARCHAR(255),
                    posisi VARCHAR(255),
                    kompetensi VARCHAR(255) NOT NULL,
                    definisi_operasional TEXT,
                    indikator_level_standar TEXT,
                    acuan_jd VARCHAR(255),
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
            `);
            console.log("Verified competency_templates table exists.");
        } catch (e) { console.error("Failed to create competency_templates:", e.message); }

        // MIGRATION: Target/standard score (1-4 scale) per competency, set by HR. Nullable since
        // existing rows predate this field and are backfilled gradually.
        try {
            await connection.query("ALTER TABLE competency_templates ADD COLUMN standar_jabatan TINYINT");
            console.log("Added standar_jabatan column to competency_templates.");
        } catch (e) { /* Ignore if exists */ }

        // History of leader-submitted "Aktual" scores per team member per competency, one row
        // per competency per quarter. A quarter is immutable once any rows exist for it (see the
        // POST /api/competency-assessments lock check in server.js) - there is no separate
        // approval step, saving is what makes a quarter final.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS competency_assessments (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    employee_id VARCHAR(50) NOT NULL,
                    competency_template_id INT NOT NULL,
                    actual_score TINYINT NOT NULL,
                    assessed_at DATETIME NOT NULL,
                    assessed_by_employee_id VARCHAR(50),
                    assessed_by_name VARCHAR(255),
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_employee_assessed (employee_id, assessed_at)
                )
            `);
            console.log("Verified competency_assessments table exists.");
        } catch (e) { console.error("Failed to create competency_assessments:", e.message); }

        // MIGRATION: Quarter/year period for each assessment row, replacing the earlier
        // "most recent two timestamp groups" heuristic with an explicit, queryable period.
        try {
            await connection.query("ALTER TABLE competency_assessments ADD COLUMN quarter TINYINT");
            console.log("Added quarter column to competency_assessments.");
        } catch (e) { /* Ignore if exists */ }
        try {
            await connection.query("ALTER TABLE competency_assessments ADD COLUMN year SMALLINT");
            console.log("Added year column to competency_assessments.");
        } catch (e) { /* Ignore if exists */ }
        try {
            await connection.query("ALTER TABLE competency_assessments ADD UNIQUE KEY uniq_employee_competency_period (employee_id, competency_template_id, quarter, year)");
            console.log("Added uniq_employee_competency_period key to competency_assessments.");
        } catch (e) { /* Ignore if exists */ }

        // The leader's free-text note/recommendation for a team member, one per employee per
        // quarter - kept separate from competency_assessments since it isn't per-competency.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS competency_assessment_notes (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    employee_id VARCHAR(50) NOT NULL,
                    quarter TINYINT NOT NULL,
                    year SMALLINT NOT NULL,
                    notes TEXT,
                    assessed_by_employee_id VARCHAR(50),
                    assessed_by_name VARCHAR(255),
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_employee_notes_period (employee_id, quarter, year)
                )
            `);
            console.log("Verified competency_assessment_notes table exists.");
        } catch (e) { console.error("Failed to create competency_assessment_notes:", e.message); }

        // A team leader may tune the Standard for a competency within their own position, but
        // must never touch the HR-authored competency_templates row itself (name, definition,
        // indicator, JD reference, or its original standard) - not even for the same position,
        // since that row is the one HR also sees/edits. This table holds just that one number,
        // keyed by (position, type, name) so it applies regardless of whether the HR source row
        // for that competency lives under "Umum" or the position itself.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS competency_standard_overrides (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    position VARCHAR(255) NOT NULL,
                    competency_type VARCHAR(255) NOT NULL,
                    competency_name VARCHAR(255) NOT NULL,
                    standard_score TINYINT NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY uniq_standard_override (position, competency_type, competency_name)
                )
            `);
            console.log("Verified competency_standard_overrides table exists.");
        } catch (e) { console.error("Failed to create competency_standard_overrides:", e.message); }

        // No leader action in the Competency Dictionary takes effect immediately - every Add,
        // Edit, Delete (FUNCTIONAL) and Standard adjustment (CORE) is queued here first. HR
        // approving it is what actually writes to competency_templates /
        // competency_standard_overrides; rejecting it just marks the row REJECTED and nothing
        // the leader did ever touches real data.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS competency_change_requests (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    requester_id VARCHAR(50) NOT NULL,
                    position VARCHAR(255) NOT NULL,
                    action ENUM('ADD', 'EDIT', 'DELETE', 'STANDARD_OVERRIDE') NOT NULL,
                    competency_type VARCHAR(255) NOT NULL,
                    competency_name VARCHAR(255) NOT NULL,
                    target_template_id INT,
                    payload_json TEXT,
                    previous_json TEXT,
                    status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
                    reviewed_by VARCHAR(50),
                    reviewed_at DATETIME,
                    rejection_reason TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
            `);
            console.log("Verified competency_change_requests table exists.");
        } catch (e) { console.error("Failed to create competency_change_requests:", e.message); }

        // Which employee competencies (competency_templates.kompetensi, by name - the same name can
        // sit under several positions) a piece of learning develops: an internal training session
        // (meeting), a Training Plan, an online module (course) or an external training request.
        // Drives the "close your competency gap" recommendations. See COMPETENCY TAGS in server.js.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS competency_tags (
                    source_type VARCHAR(20) NOT NULL,
                    source_id INT NOT NULL,
                    competency_name VARCHAR(255) NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (source_type, source_id, competency_name),
                    INDEX idx_competency_tags_name (competency_name)
                ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
            `);
            console.log("Verified competency_tags table exists.");
        } catch (e) { console.error("Failed to create competency_tags:", e.message); }

        // Audit trail behind the Admin Panel's "Logs" menu - one row per successful write request
        // (and per login), recorded by the activityLogger middleware in server.js.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS activity_logs (
                    id BIGINT AUTO_INCREMENT PRIMARY KEY,
                    actor_user_id VARCHAR(50),
                    actor_employee_id VARCHAR(50),
                    actor_name VARCHAR(255),
                    actor_email VARCHAR(255),
                    actor_role VARCHAR(20),
                    module VARCHAR(50) NOT NULL,
                    action VARCHAR(50) NOT NULL,
                    target_id VARCHAR(100),
                    target_label VARCHAR(500),
                    method VARCHAR(10),
                    path VARCHAR(500),
                    status_code INT,
                    ip_address VARCHAR(100),
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_activity_logs_created (created_at),
                    INDEX idx_activity_logs_module (module, created_at)
                )
            `);
            console.log("Verified activity_logs table exists.");
        } catch (e) { console.error("Failed to create activity_logs:", e.message); }
        // Field-level before/after diff for updates: JSON array of { field, from, to }.
        try {
            await connection.query("ALTER TABLE activity_logs ADD COLUMN changes MEDIUMTEXT");
            console.log("Added changes column to activity_logs.");
        } catch (e) { /* Ignore if exists */ }
        // Set when HR performed the action while signed in as another user (Admin Panel > impersonation) -
        // the actor_* columns hold the impersonated user, these hold the HR account behind it.
        try {
            await connection.query("ALTER TABLE activity_logs ADD COLUMN impersonator_user_id VARCHAR(255) NULL, ADD COLUMN impersonator_name VARCHAR(255) NULL, ADD COLUMN impersonator_email VARCHAR(255) NULL");
            console.log("Added impersonator columns to activity_logs.");
        } catch (e) { /* Ignore if exists */ }

        // An employee asking to join a scheduled internal training from the Calendar. HR approves or
        // rejects it; approving adds the employee to the meeting's guests_json (its participant list).
        // One row per (meeting, employee) - a rejected request is re-opened in place if they ask again.
        try {
            await connection.query(`
                CREATE TABLE IF NOT EXISTS meeting_join_requests (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    meeting_id INT NOT NULL,
                    employee_id VARCHAR(50) NOT NULL,
                    employee_name VARCHAR(255),
                    employee_email VARCHAR(255),
                    status VARCHAR(20) NOT NULL DEFAULT 'Pending',
                    rejection_reason TEXT,
                    decided_by VARCHAR(255),
                    decided_at DATETIME,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    UNIQUE KEY unique_meeting_employee (meeting_id, employee_id),
                    INDEX idx_meeting_join_requests_status (status),
                    FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
                )
            `);
            console.log("Verified meeting_join_requests table exists.");
        } catch (e) { console.error("Failed to create meeting_join_requests:", e.message); }

        // Backfill idp_plans.imported_by for plans imported before that column existed: each import
        // request is logged right after its plans are inserted, so the first IDP import log within a
        // few seconds after a plan's created_at is the request that created it.
        try {
            const [backfill] = await connection.query(`
                UPDATE idp_plans p
                JOIN activity_logs l ON l.id = (
                    SELECT l2.id FROM activity_logs l2
                    WHERE l2.module = 'idp' AND l2.action = 'import'
                      AND l2.created_at BETWEEN p.created_at AND p.created_at + INTERVAL 30 SECOND
                    ORDER BY l2.created_at LIMIT 1
                )
                -- updated_at = updated_at keeps ON UPDATE CURRENT_TIMESTAMP from stamping the backfill as an edit.
                SET p.imported_by = COALESCE(l.impersonator_name, l.actor_name), p.imported_at = p.created_at,
                    p.updated_at = p.updated_at
                WHERE p.imported_by IS NULL
            `);
            if (backfill.affectedRows) console.log(`Backfilled imported_by on ${backfill.affectedRows} idp_plans.`);
        } catch (e) { console.error("Failed to backfill idp_plans.imported_by:", e.message); }

        connection.release();
    } catch (err) {
        console.error('Database initialization failed:', err);
    }
};

export default pool;
