// Sends one test email with the SMTP settings in .env - the same ones the LMS uses for notification
// emails - to check them before relying on them. Usage: npm run test:email -- someone@nusa.id
import 'dotenv/config';
import nodemailer from 'nodemailer';

const to = process.argv[2];
if (!to || !to.includes('@')) {
    console.error('Usage: npm run test:email -- <recipient email>');
    process.exit(1);
}
const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter(key => !process.env[key]);
if (missing.length > 0) {
    console.error(`Fill in ${missing.join(', ')} in .env first.`);
    process.exit(1);
}

const port = parseInt(process.env.SMTP_PORT || '587');
const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});
const from = process.env.SMTP_FROM || `"LMS NUSA" <${process.env.SMTP_USER}>`;

console.log(`SMTP ${process.env.SMTP_HOST}:${port} (${secure ? 'SSL' : 'STARTTLS'}) as ${process.env.SMTP_USER}`);
try {
    await transporter.verify();
    console.log('Login OK.');
    const info = await transporter.sendMail({
        from,
        to,
        subject: '[LMS] Uji email notifikasi',
        text: 'Ini email uji dari LMS NUSA. Kalau email ini sampai, pengaturan SMTP sudah benar dan email notifikasi LMS siap dipakai.',
        html: '<div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;"><h2 style="color:#4338ca;">LMS NUSA</h2><p>Ini email uji dari LMS NUSA. Kalau email ini sampai, pengaturan SMTP sudah benar dan email notifikasi LMS siap dipakai.</p></div>'
    });
    console.log(`Sent to ${to} from ${from} - ${info.response}`);
} catch (err) {
    console.error(`Failed: ${err.message}`);
    process.exit(1);
}
