const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createExcelWorkbook } = require('./spreadsheet');

const SITE_ROOT = __dirname;
const MAX_BODY_BYTES = 8 * 1024;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 5;
const APPOINTMENT_TIMES = ['09:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '02:00 PM', '03:00 PM', '04:00 PM', '05:00 PM', '06:00 PM', '07:00 PM'];
const TREATMENT_NAMES = new Set(['Electrotherapy', 'Manual Mobilization', 'Gait Training', 'Static Cycling', 'Shoulder Wheel and Pulley Exercises']);
const PRIVATE_STORE = path.join(SITE_ROOT, '.private');
const APPOINTMENT_STORE = path.join(PRIVATE_STORE, 'appointments.json');
const COMPLETED_APPOINTMENTS_DIRECTORY = path.join(PRIVATE_STORE, 'completed-appointments');
const COMPLETED_RETENTION_MONTHS = 3;
const DOCTOR_SESSION_COOKIE = 'doctor_session';
const DOCTOR_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const requestsByIp = new Map();
const followUpRequestsByIp = new Map();
const doctorLoginAttemptsByIp = new Map();
const doctorSessions = new Map();
const appointmentsBeingConfirmed = new Set();
const appointmentsBeingCompleted = new Set();
let appointmentStoreQueue = Promise.resolve();

loadEnvFile();

function loadEnvFile() {
    const envPath = path.join(SITE_ROOT, '.env');
    if (!fs.existsSync(envPath)) return;

    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const separator = line.indexOf('=');
        if (separator < 1) continue;

        const name = line.slice(0, separator).trim();
        let value = line.slice(separator + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }
        if (process.env[name] === undefined) process.env[name] = value;
    }
}

function sendJson(response, statusCode, payload) {
    response.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
    });
    response.end(JSON.stringify(payload));
}

function readJson(request) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let tooLarge = false;

        request.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                tooLarge = true;
                chunks.length = 0;
                return;
            }
            if (!tooLarge) chunks.push(chunk);
        });
        request.on('end', () => {
            if (tooLarge) return reject(new Error('too_large'));
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
                reject(new Error('invalid_json'));
            }
        });
        request.on('error', reject);
    });
}

function cleanText(value, maxLength) {
    return String(value ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLength);
}

function isSameOrigin(request) {
    const origin = request.headers.origin;
    const host = request.headers.host;
    if (!origin || !host) return false;
    try {
        return new URL(origin).host === host;
    } catch {
        return false;
    }
}

function allowRequest(request, response, tracker = requestsByIp) {
    const now = Date.now();
    const forwardedFor = process.env.TRUST_PROXY === '1' ? request.headers['x-forwarded-for'] : '';
    const ip = (typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : '')
        || request.socket.remoteAddress
        || 'unknown';
    let entry = tracker.get(ip);
    if (!entry || now >= entry.resetAt) {
        entry = { count: 0, resetAt: now + RATE_WINDOW_MS };
        tracker.set(ip, entry);
    }
    if (entry.count >= RATE_LIMIT) {
        sendJson(response, 429, { success: false, message: 'Too many requests. Please try again later.' });
        return false;
    }
    entry.count += 1;
    return true;
}

function withAppointmentStoreLock(task) {
    const operation = appointmentStoreQueue.then(task, task);
    appointmentStoreQueue = operation.catch(() => {});
    return operation;
}

function getIndiaDateKey(value) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date(value));
}

function getThreeMonthCutoff(now = new Date()) {
    const cutoff = new Date(now);
    const originalDay = cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear(), cutoff.getUTCMonth() - COMPLETED_RETENTION_MONTHS, 1);
    const lastDayOfTargetMonth = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
    cutoff.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
    return cutoff;
}

function toExcelCell(value) {
    const text = String(value ?? '');
    return text.startsWith('=') || text.startsWith('+') || text.startsWith('-') || text.startsWith('@')
        ? `'${text}`
        : text;
}

async function writeCompletedAppointmentsWorkbook(appointments, appointmentDate) {
    const completedDate = appointmentDate;
    const rows = [[
        'Appointment date', 'Appointment time', 'Completed date (India)', 'Completed at (UTC)',
        'Patient name', 'Phone', 'Patient email', 'Service', 'Treatment', 'Concerns', 'Home location', 'Appointment ID'
    ]];
    for (const appointment of appointments) {
        if (appointment.status !== 'completed' || !appointment.completedAt
            || appointment.preferredDate !== completedDate) continue;
        rows.push([
            appointment.preferredDate,
            appointment.preferredTime,
            getIndiaDateKey(appointment.completedAt),
            appointment.completedAt,
            appointment.name,
            appointment.phone,
            appointment.email,
            appointment.serviceType,
            appointment.treatment,
            appointment.concerns,
            appointment.patientLocation,
            appointment.id
        ].map(toExcelCell));
    }

    await fs.promises.mkdir(COMPLETED_APPOINTMENTS_DIRECTORY, { recursive: true, mode: 0o700 });
    await fs.promises.chmod(COMPLETED_APPOINTMENTS_DIRECTORY, 0o700);
    const fileName = `completed-appointments-${completedDate}.xlsx`;
    const filePath = path.join(COMPLETED_APPOINTMENTS_DIRECTORY, fileName);
    const temporaryFile = path.join(COMPLETED_APPOINTMENTS_DIRECTORY, `.${crypto.randomUUID()}.tmp`);
    try {
        await fs.promises.writeFile(temporaryFile, createExcelWorkbook(rows), { mode: 0o600 });
        await fs.promises.rename(temporaryFile, filePath);
    } finally {
        await fs.promises.rm(temporaryFile, { force: true }).catch(() => {});
    }
    return fileName;
}

async function pruneCompletedAppointments() {
    return withAppointmentStoreLock(async () => {
        const cutoff = getThreeMonthCutoff();
        const appointments = await readAppointments();
        const retainedAppointments = appointments.filter((appointment) => {
            if (appointment.status !== 'completed') return true;
            const completedTime = Date.parse(appointment.completedAt || '');
            return Number.isFinite(completedTime) && completedTime >= cutoff.getTime();
        });
        if (retainedAppointments.length !== appointments.length) await writeAppointments(retainedAppointments);

        const completedByDate = new Map();
        for (const appointment of retainedAppointments) {
            if (appointment.status !== 'completed' || !appointment.completedAt || !appointment.preferredDate) continue;
            const date = appointment.preferredDate;
            if (!completedByDate.has(date)) completedByDate.set(date, []);
            completedByDate.get(date).push(appointment);
        }

        let existingFiles = [];
        try {
            existingFiles = await fs.promises.readdir(COMPLETED_APPOINTMENTS_DIRECTORY);
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
        for (const fileName of existingFiles) {
            if (!/^completed-appointments-\d{4}-\d{2}-\d{2}\.xlsx$/.test(fileName)) continue;
            const date = fileName.slice('completed-appointments-'.length, -'.xlsx'.length);
            if (!completedByDate.has(date)) {
                await fs.promises.rm(path.join(COMPLETED_APPOINTMENTS_DIRECTORY, fileName), { force: true });
            }
        }
        for (const [date, dailyAppointments] of completedByDate) {
            await writeCompletedAppointmentsWorkbook(dailyAppointments, date);
        }
        return retainedAppointments.length !== appointments.length;
    });
}

async function readAppointments() {
    try {
        const stored = JSON.parse(await fs.promises.readFile(APPOINTMENT_STORE, 'utf8'));
        return Array.isArray(stored) ? stored : [];
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}

async function writeAppointments(appointments) {
    const directory = path.dirname(APPOINTMENT_STORE);
    await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.promises.chmod(directory, 0o700);
    const temporaryFile = path.join(directory, `.appointments-${crypto.randomUUID()}.tmp`);
    try {
        await fs.promises.writeFile(temporaryFile, JSON.stringify(appointments, null, 2), { mode: 0o600 });
        await fs.promises.rename(temporaryFile, APPOINTMENT_STORE);
    } finally {
        await fs.promises.rm(temporaryFile, { force: true }).catch(() => {});
    }
}

async function addPendingAppointment(booking) {
    return withAppointmentStoreLock(async () => {
        const appointments = await readAppointments();
        const appointment = {
        id: crypto.randomUUID(),
        name: booking.name,
        phone: booking.phone,
        email: booking.email,
        preferredDate: booking.preferredDate,
        preferredTime: booking.preferredTime,
        serviceType: booking.serviceType,
        treatment: booking.treatment,
        concerns: booking.concerns,
        patientLocation: booking.patientLocation,
        status: 'pending',
        createdAt: new Date().toISOString(),
        calendarEventId: null,
        calendarUpdated: false
    };
        appointments.push(appointment);
        await writeAppointments(appointments);
        return appointment;
    });
}

async function updateAppointmentRecord(id, updates) {
    return withAppointmentStoreLock(async () => {
        const appointments = await readAppointments();
        const index = appointments.findIndex((appointment) => appointment.id === id);
        if (index === -1) return null;
        appointments[index] = { ...appointments[index], ...updates };
        await writeAppointments(appointments);
        return appointments[index];
    });
}

function getDoctorSessionToken(request) {
    const cookies = String(request.headers.cookie || '').split(';');
    const sessionCookie = cookies.map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(`${DOCTOR_SESSION_COOKIE}=`));
    if (!sessionCookie) return '';
    try {
        return decodeURIComponent(sessionCookie.slice(DOCTOR_SESSION_COOKIE.length + 1));
    } catch {
        return '';
    }
}

function getDoctorSession(request) {
    const token = getDoctorSessionToken(request);
    const session = doctorSessions.get(token);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
        doctorSessions.delete(token);
        return null;
    }
    return { token, session };
}

function secureSecretMatches(candidate, expected) {
    const candidateHash = crypto.createHash('sha256').update(String(candidate)).digest();
    const expectedHash = crypto.createHash('sha256').update(String(expected)).digest();
    return crypto.timingSafeEqual(candidateHash, expectedHash);
}

function setDoctorSessionCookie(request, response, token, maxAgeSeconds) {
    const forwardedProto = process.env.TRUST_PROXY === '1' ? request.headers['x-forwarded-proto'] : '';
    const secure = Boolean(request.socket.encrypted) || forwardedProto === 'https';
    const cookie = `${DOCTOR_SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/api/doctor; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`;
    response.setHeader('Set-Cookie', cookie);
}

async function sendTwilioSms({ accountSid, credentialUsername, credentialPassword, messagingServiceSid, fromNumber, dltPeId, dltTemplateId, to, body }) {
    const form = new URLSearchParams({ To: to, Body: body });
    if (messagingServiceSid) form.set('MessagingServiceSid', messagingServiceSid);
    else form.set('From', fromNumber);
    if (dltPeId && dltTemplateId) {
        form.set('DltPEId', dltPeId);
        form.set('DltTemplateId', dltTemplateId);
    }

    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
    const authorization = Buffer.from(`${credentialUsername}:${credentialPassword}`).toString('base64');
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                Authorization: `Basic ${authorization}`,
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json'
            },
            body: form.toString(),
            signal: AbortSignal.timeout(10000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            console.error(`Twilio rejected the appointment SMS (HTTP ${response.status}, code ${result.code || 'unknown'}).`);
            return false;
        }
        return true;
    } catch (error) {
        console.error(`Twilio appointment SMS request failed (${error.name || 'network error'}).`);
        return false;
    }
}

async function sendAppointmentSms(request, response) {
    if (!isSameOrigin(request)) {
        return sendJson(response, 403, { success: false, message: 'Request origin was not accepted.' });
    }
    if (!String(request.headers['content-type'] || '').includes('application/json')) {
        return sendJson(response, 415, { success: false, message: 'Expected a JSON booking request.' });
    }
    if (!allowRequest(request, response)) return;

    let data;
    try {
        data = await readJson(request);
    } catch (error) {
        const isLarge = error.message === 'too_large';
        return sendJson(response, isLarge ? 413 : 400, {
            success: false,
            message: isLarge ? 'Booking request is too large.' : 'Booking request was not valid JSON.'
        });
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return sendJson(response, 400, { success: false, message: 'Booking request was not valid.' });
    }

    const name = cleanText(data.name, 36);
    const phone = cleanText(data.phone, 10);
    const preferredDate = cleanText(data.preferred_date, 10);
    const preferredTime = cleanText(data.preferred_time, 8);
    const serviceType = data.service_type === 'home' ? 'Home Service' : data.service_type === 'self' ? 'Clinical Visit' : '';

    if (!name || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate)
        || !APPOINTMENT_TIMES.includes(preferredTime)
        || !serviceType) {
        return sendJson(response, 400, { success: false, message: 'Please provide valid appointment details.' });
    }

    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const apiKeySid = process.env.TWILIO_API_KEY_SID;
    const apiKeySecret = process.env.TWILIO_API_KEY_SECRET;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
    const fromNumber = process.env.TWILIO_FROM_NUMBER;
    const dltPeId = process.env.TWILIO_DLT_PE_ID;
    const dltTemplateId = process.env.TWILIO_DLT_TEMPLATE_ID;
    const doctorSmsTo = process.env.DOCTOR_SMS_TO;

    if (Boolean(apiKeySid) !== Boolean(apiKeySecret)) {
        return sendJson(response, 503, { success: false, message: 'The clinic SMS credentials are incomplete.' });
    }
    const credentialUsername = apiKeySid || accountSid;
    const credentialPassword = apiKeySecret || authToken;
    if (!accountSid || !credentialUsername || !credentialPassword || (!messagingServiceSid && !fromNumber)
        || !doctorSmsTo || !/^\+[1-9]\d{7,14}$/.test(doctorSmsTo)) {
        return sendJson(response, 503, { success: false, message: 'The clinic SMS service is not configured yet.' });
    }
    if (Boolean(dltPeId) !== Boolean(dltTemplateId)) {
        return sendJson(response, 503, { success: false, message: 'The clinic SMS DLT settings are incomplete.' });
    }

    const body = `New appointment request: ${name}, ${phone}, ${preferredDate} ${preferredTime}, ${serviceType}. See email for details.`;
    const sent = await sendTwilioSms({
        accountSid,
        credentialUsername,
        credentialPassword,
        messagingServiceSid,
        fromNumber,
        dltPeId,
        dltTemplateId,
        to: doctorSmsTo,
        body
    });
    if (!sent) {
        return sendJson(response, 502, { success: false, message: 'The SMS provider could not accept the notification.' });
    }
    return sendJson(response, 200, { success: true, status: 'accepted' });
}

function getValidBooking(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const booking = {
        name: cleanText(data.name, 70),
        phone: cleanText(data.phone, 10),
        email: cleanText(data.email, 254).toLowerCase(),
        preferredDate: cleanText(data.preferred_date, 10),
        preferredTime: cleanText(data.preferred_time, 8),
        serviceType: data.service_type === 'home' ? 'Home Service' : data.service_type === 'self' ? 'Clinical Visit' : '',
        patientLocation: cleanText(data.patient_location, 400),
        treatment: cleanText(data.treatment, 80) || cleanText(data.concerns, 80),
        concerns: cleanText(data.concerns, 600)
    };
    const parsedDate = new Date(`${booking.preferredDate}T00:00:00.000Z`);
    const dateIsValid = /^\d{4}-\d{2}-\d{2}$/.test(booking.preferredDate)
        && !Number.isNaN(parsedDate.getTime())
        && parsedDate.toISOString().startsWith(`${booking.preferredDate}T`);
    if (!booking.name || !/^\d{10}$/.test(booking.phone)
        || !TREATMENT_NAMES.has(booking.treatment)
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(booking.email)
        || !dateIsValid || !APPOINTMENT_TIMES.includes(booking.preferredTime)
        || !booking.serviceType || (booking.serviceType === 'Home Service' && !booking.patientLocation)) {
        return null;
    }

    const todayInIndia = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    if (booking.preferredDate < todayInIndia) return null;
    const dateTimes = getAppointmentDateTimes(booking.preferredDate, booking.preferredTime);
    if (!dateTimes || new Date(dateTimes.start).getTime() <= Date.now()) return null;
    return booking;
}

function getAppointmentDateTimes(preferredDate, preferredTime) {
    const match = preferredTime.match(/^(\d{2}):00 (AM|PM)$/);
    if (!match) return null;
    const hour12 = Number(match[1]);
    const hour24 = (hour12 % 12) + (match[2] === 'PM' ? 12 : 0);
    const dateParts = preferredDate.split('-').map(Number);
    const date = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2]));
    const endHour = hour24 + 1;
    const endDate = endHour === 24
        ? new Date(date.getTime() + 24 * 60 * 60 * 1000)
        : date;
    const formatDate = (value) => value.toISOString().slice(0, 10);
    const formatHour = (value) => String(value).padStart(2, '0');
    return {
        start: `${preferredDate}T${formatHour(hour24)}:00:00+05:30`,
        end: `${formatDate(endDate)}T${formatHour(endHour % 24)}:00:00+05:30`
    };
}

async function sendPatientBookingEmail(booking, clinicEmailSent = false) {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.BOOKING_EMAIL_FROM;
    if (!apiKey || !from) return clinicEmailSent;

    const text = [
        `Hello ${booking.name},`,
        '',
        'We received your appointment request. The clinic will contact you to confirm it.',
        `Requested date: ${booking.preferredDate}`,
        `Requested time: ${booking.preferredTime} (India Standard Time)`,
        `Service: ${booking.serviceType}`,
        booking.treatment ? `Treatment: ${booking.treatment}` : '',
        '',
        'Relief Physiotherapy Centre'
    ].filter(Boolean).join('\n');

    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({
                from,
                to: [booking.email],
                subject: 'We received your appointment request',
                text
            }),
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) console.error(`Patient confirmation email was rejected (HTTP ${response.status}).`);
        return response.ok;
    } catch (error) {
        console.error(`Patient confirmation email request failed (${error.name || 'network error'}).`);
        return false;
    }
}

async function sendClinicBookingEmail(booking) {
    const clinicEmail = cleanText(process.env.CLINIC_BOOKING_EMAIL || 'itsmeucantfind5@gmail.com', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clinicEmail)) return false;

    const resendReceiptConfigured = Boolean(process.env.RESEND_API_KEY && process.env.BOOKING_EMAIL_FROM);
    const form = new URLSearchParams({
        ...(resendReceiptConfigured ? {} : { _cc: booking.email }),
        _subject: `New appointment request - ${booking.preferredDate} ${booking.preferredTime}`,
        _captcha: 'false',
        name: booking.name,
        phone: booking.phone,
        email: booking.email,
        service: booking.serviceType,
        date: booking.preferredDate,
        time: booking.preferredTime,
        treatment: booking.treatment || 'Not specified',
        concerns: booking.concerns || 'Not provided',
        patient_location: booking.patientLocation || 'Not applicable'
    });

    try {
        const response = await fetch(`https://formsubmit.co/ajax/${clinicEmail}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json'
            },
            body: form.toString(),
            signal: AbortSignal.timeout(10000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || result.success === false || result.success === 'false') {
            console.error(`FormSubmit rejected the clinic booking email (HTTP ${response.status}).`);
            return false;
        }
        return true;
    } catch (error) {
        console.error(`Clinic booking email request failed (${error.name || 'network error'}).`);
        return false;
    }
}

async function sendAppointmentConfirmedEmail(appointment) {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.BOOKING_EMAIL_FROM;
    const text = [
        `Hello ${appointment.name},`,
        '',
        'Your physiotherapy appointment has been confirmed by the clinic.',
        `Date: ${appointment.preferredDate}`,
        `Time: ${appointment.preferredTime} (India Standard Time)`,
        `Service: ${appointment.serviceType}`,
        appointment.treatment ? `Treatment: ${appointment.treatment}` : '',
        '',
        'Relief Physiotherapy Centre'
    ].filter(Boolean).join('\n');

    if (!apiKey || !from) {
        return sendConfirmedEmailViaFormSubmit(appointment, text);
    }

    try {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({
                from,
                to: [appointment.email],
                subject: 'Your physiotherapy appointment is confirmed',
                text
            }),
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) console.error(`Appointment confirmation email was rejected (HTTP ${response.status}).`);
        return response.ok;
    } catch (error) {
        console.error(`Appointment confirmation email request failed (${error.name || 'network error'}).`);
        return false;
    }
}

async function sendConfirmedEmailViaFormSubmit(appointment, message, subject = 'Appointment confirmed - Relief Physiotherapy Centre') {
    const clinicEmail = cleanText(process.env.CLINIC_BOOKING_EMAIL || 'itsmeucantfind5@gmail.com', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clinicEmail)) return false;

    const form = new URLSearchParams({
        _subject: subject,
        _captcha: 'false',
        _cc: appointment.email,
        name: 'Relief Physiotherapy Centre',
        email: appointment.email,
        message
    });
    try {
        const response = await fetch(`https://formsubmit.co/ajax/${clinicEmail}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json'
            },
            body: form.toString(),
            signal: AbortSignal.timeout(10000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || result.success === false || result.success === 'false') {
            console.error(`FormSubmit rejected the patient confirmation email (HTTP ${response.status}).`);
            return false;
        }
        return true;
    } catch (error) {
        console.error(`FormSubmit patient confirmation request failed (${error.name || 'network error'}).`);
        return false;
    }
}

async function getGoogleCalendarAccessToken() {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
    if (!clientId || !clientSecret || !refreshToken) return null;

    try {
        const response = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: 'refresh_token'
            }).toString(),
            signal: AbortSignal.timeout(10000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.access_token) {
            console.error(`Google Calendar authorization failed (HTTP ${response.status}).`);
            return null;
        }
        return result.access_token;
    } catch (error) {
        console.error(`Google Calendar token request failed (${error.name || 'network error'}).`);
        return null;
    }
}

async function createGoogleCalendarInvite(booking) {
    const doctorEmail = cleanText(process.env.CALENDAR_DOCTOR_EMAIL || 'ashok_kumarsamala@yahoo.com', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(doctorEmail)) return false;
    const accessToken = await getGoogleCalendarAccessToken();
    if (!accessToken) return false;
    const dateTimes = getAppointmentDateTimes(booking.preferredDate, booking.preferredTime);
    if (!dateTimes) return false;

    const attendees = [...new Set([doctorEmail, booking.email])].map((email) => ({ email }));
    const event = {
        summary: `Appointment request — ${booking.treatment || 'Physiotherapy'}`,
        status: 'tentative',
        description: [
            `Patient: ${booking.name}`,
            `Service: ${booking.serviceType}`,
            booking.treatment ? `Treatment: ${booking.treatment}` : '',
            'Status: pending clinic confirmation.'
        ].filter(Boolean).join('\n'),
        ...(booking.serviceType === 'Home Service' && booking.patientLocation
            ? { location: booking.patientLocation }
            : {}),
        start: { dateTime: dateTimes.start, timeZone: 'Asia/Kolkata' },
        end: { dateTime: dateTimes.end, timeZone: 'Asia/Kolkata' },
        attendees,
        reminders: {
            useDefault: false,
            overrides: [
                { method: 'email', minutes: 24 * 60 },
                { method: 'popup', minutes: 30 }
            ]
        }
    };
    const calendarId = encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || 'primary');

    try {
        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events?sendUpdates=all`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify(event),
            signal: AbortSignal.timeout(10000)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            console.error(`Google Calendar rejected the appointment invite (HTTP ${response.status}).`);
            return null;
        }
        return typeof result.id === 'string' ? result.id : null;
    } catch (error) {
        console.error(`Google Calendar event request failed (${error.name || 'network error'}).`);
        return null;
    }
}

async function confirmGoogleCalendarInvite(appointment) {
    if (!appointment.calendarEventId) return false;
    const accessToken = await getGoogleCalendarAccessToken();
    if (!accessToken) return false;
    const calendarId = encodeURIComponent(process.env.GOOGLE_CALENDAR_ID || 'primary');
    const eventId = encodeURIComponent(appointment.calendarEventId);
    const event = {
        summary: `Confirmed appointment — ${appointment.treatment || 'Physiotherapy'}`,
        description: [
            `Patient: ${appointment.name}`,
            `Service: ${appointment.serviceType}`,
            appointment.treatment ? `Treatment: ${appointment.treatment}` : '',
            'Status: confirmed by the clinic.'
        ].filter(Boolean).join('\n'),
        status: 'confirmed'
    };

    try {
        const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events/${eventId}?sendUpdates=all`, {
            method: 'PATCH',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify(event),
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) console.error(`Google Calendar could not update the confirmed appointment (HTTP ${response.status}).`);
        return response.ok;
    } catch (error) {
        console.error(`Google Calendar confirmation update failed (${error.name || 'network error'}).`);
        return false;
    }
}

async function sendBookingFollowUp(request, response) {
    if (!isSameOrigin(request)) {
        return sendJson(response, 403, { success: false, message: 'Request origin was not accepted.' });
    }
    if (!String(request.headers['content-type'] || '').includes('application/json')) {
        return sendJson(response, 415, { success: false, message: 'Expected a JSON booking request.' });
    }
    if (!allowRequest(request, response, followUpRequestsByIp)) return;

    let data;
    try {
        data = await readJson(request);
    } catch (error) {
        const isLarge = error.message === 'too_large';
        return sendJson(response, isLarge ? 413 : 400, {
            success: false,
            message: isLarge ? 'Booking request is too large.' : 'Booking request was not valid JSON.'
        });
    }

    const booking = getValidBooking(data);
    if (!booking) {
        return sendJson(response, 400, { success: false, message: 'Please provide valid appointment details.' });
    }

    let appointment;
    try {
        appointment = await addPendingAppointment(booking);
    } catch (error) {
        console.error(`Pending appointment could not be saved (${error.code || 'storage error'}).`);
        return sendJson(response, 500, { success: false, message: 'The doctor confirmation request could not be saved.' });
    }

    const clinicEmailSent = await sendClinicBookingEmail(booking);
    const patientEmailSent = await sendPatientBookingEmail(booking, clinicEmailSent);
    const calendarEventId = await createGoogleCalendarInvite(booking);
    try {
        await updateAppointmentRecord(appointment.id, {
            calendarEventId,
            clinicEmailSent,
            patientEmailSent,
            calendarInviteCreated: Boolean(calendarEventId)
        });
    } catch (error) {
        console.error(`Appointment notification status could not be saved (${error.code || 'storage error'}).`);
    }
    return sendJson(response, 200, {
        success: true,
        clinicEmailSent,
        patientEmailSent,
        calendarInviteCreated: Boolean(calendarEventId),
        doctorPortalSaved: true
    });
}

async function doctorLogin(request, response) {
    if (!isSameOrigin(request)) {
        return sendJson(response, 403, { success: false, message: 'Request origin was not accepted.' });
    }
    if (!String(request.headers['content-type'] || '').includes('application/json')) {
        return sendJson(response, 415, { success: false, message: 'Expected a JSON sign-in request.' });
    }
    if (!allowRequest(request, response, doctorLoginAttemptsByIp)) return;

    const configuredPassword = process.env.DOCTOR_DASHBOARD_PASSWORD || '';
    if (configuredPassword.length < 12) {
        return sendJson(response, 503, { success: false, message: 'The doctor portal is not configured yet. Contact the site administrator.' });
    }

    let data;
    try {
        data = await readJson(request);
    } catch {
        return sendJson(response, 400, { success: false, message: 'Sign-in request was not valid.' });
    }
    const password = typeof data?.password === 'string' ? data.password.slice(0, 256) : '';
    if (!secureSecretMatches(password, configuredPassword)) {
        return sendJson(response, 401, { success: false, message: 'The password was not accepted.' });
    }

    const token = crypto.randomBytes(32).toString('base64url');
    doctorSessions.set(token, { expiresAt: Date.now() + DOCTOR_SESSION_TTL_MS });
    setDoctorSessionCookie(request, response, token, Math.floor(DOCTOR_SESSION_TTL_MS / 1000));
    return sendJson(response, 200, { success: true });
}

function doctorLogout(request, response) {
    if (!isSameOrigin(request)) {
        return sendJson(response, 403, { success: false, message: 'Request origin was not accepted.' });
    }
    const activeSession = getDoctorSession(request);
    if (activeSession) doctorSessions.delete(activeSession.token);
    setDoctorSessionCookie(request, response, '', 0);
    return sendJson(response, 200, { success: true });
}

async function listDoctorAppointments(request, response) {
    if (!getDoctorSession(request)) {
        return sendJson(response, 401, { success: false, message: 'Please sign in to view appointments.' });
    }
    try {
        const appointments = (await readAppointments())
            .filter((appointment) => appointment.status === 'pending' || appointment.status === 'confirmed');
        appointments.sort((left, right) => {
            if (left.status !== right.status) return left.status === 'pending' ? -1 : 1;
            return `${left.preferredDate} ${left.preferredTime}`.localeCompare(`${right.preferredDate} ${right.preferredTime}`);
        });
        return sendJson(response, 200, {
            success: true,
            appointments: appointments.map((appointment) => ({
                id: appointment.id,
                name: appointment.name,
                phone: appointment.phone,
                email: appointment.email,
                preferredDate: appointment.preferredDate,
                preferredTime: appointment.preferredTime,
                serviceType: appointment.serviceType,
                treatment: appointment.treatment,
                concerns: appointment.concerns || '',
                patientLocation: appointment.patientLocation || '',
                status: appointment.status,
                calendarInviteCreated: appointment.calendarInviteCreated === true,
                calendarUpdated: appointment.calendarUpdated === true
            }))
        });
    } catch (error) {
        console.error(`Doctor appointment list could not be read (${error.code || 'storage error'}).`);
        return sendJson(response, 500, { success: false, message: 'Appointments could not be loaded. Please try again.' });
    }
}

async function confirmDoctorAppointment(request, response, appointmentId) {
    if (!isSameOrigin(request)) {
        return sendJson(response, 403, { success: false, message: 'Request origin was not accepted.' });
    }
    if (!getDoctorSession(request)) {
        return sendJson(response, 401, { success: false, message: 'Please sign in to confirm appointments.' });
    }
    if (!String(request.headers['content-type'] || '').includes('application/json')) {
        return sendJson(response, 415, { success: false, message: 'Expected a confirmation request.' });
    }
    if (appointmentsBeingConfirmed.has(appointmentId)) {
        return sendJson(response, 409, { success: false, message: 'This appointment is already being confirmed.' });
    }

    appointmentsBeingConfirmed.add(appointmentId);
    try {
        const appointments = await readAppointments();
        const appointment = appointments.find((item) => item.id === appointmentId);
        if (!appointment) {
            return sendJson(response, 404, { success: false, message: 'Appointment not found.' });
        }
        if (appointment.status !== 'pending') {
            return sendJson(response, 409, { success: false, message: 'This appointment is already confirmed.' });
        }

        await updateAppointmentRecord(appointmentId, {
            status: 'confirmed',
            confirmedAt: new Date().toISOString(),
            calendarUpdated: false
        });

        const calendarUpdated = await confirmGoogleCalendarInvite(appointment);
        await updateAppointmentRecord(appointmentId, { calendarUpdated });
        return sendJson(response, 200, {
            success: true,
            emailDraftRequired: true,
            calendarUpdated
        });
    } catch (error) {
        console.error(`Appointment confirmation could not be completed (${error.code || 'confirmation error'}).`);
        return sendJson(response, 500, { success: false, message: 'The confirmation could not be completed. Refresh the page and check its status.' });
    } finally {
        appointmentsBeingConfirmed.delete(appointmentId);
    }
}

async function completeDoctorAppointment(request, response, appointmentId) {
    if (!isSameOrigin(request)) {
        return sendJson(response, 403, { success: false, message: 'Request origin was not accepted.' });
    }
    if (!getDoctorSession(request)) {
        return sendJson(response, 401, { success: false, message: 'Please sign in to complete appointments.' });
    }
    if (!String(request.headers['content-type'] || '').includes('application/json')) {
        return sendJson(response, 415, { success: false, message: 'Expected an appointment completion request.' });
    }
    if (appointmentsBeingCompleted.has(appointmentId)) {
        return sendJson(response, 409, { success: false, message: 'This appointment is already being completed.' });
    }

    appointmentsBeingCompleted.add(appointmentId);
    try {
        const result = await withAppointmentStoreLock(async () => {
            const appointments = await readAppointments();
            const appointment = appointments.find((item) => item.id === appointmentId);
            if (!appointment) return { errorStatus: 404, message: 'Appointment not found.' };
            if (appointment.status === 'completed') {
                const archiveFile = await writeCompletedAppointmentsWorkbook(appointments, appointment.preferredDate);
                return { archiveFile, status: 'completed' };
            }
            if (appointment.status !== 'confirmed') {
                return { errorStatus: 409, message: 'Only confirmed appointments can be marked done.' };
            }

            const completedAt = new Date().toISOString();
            const updatedAppointment = { ...appointment, status: 'completed', completedAt };
            const updatedAppointments = appointments.map((item) => item.id === appointmentId ? updatedAppointment : item);
            const archiveFile = await writeCompletedAppointmentsWorkbook(updatedAppointments, appointment.preferredDate);
            await writeAppointments(updatedAppointments);
            return { archiveFile, status: 'completed' };
        });
        if (result.errorStatus) {
            return sendJson(response, result.errorStatus, { success: false, message: result.message });
        }
        return sendJson(response, 200, {
            success: true,
            archived: true,
            status: result.status,
            archiveFile: result.archiveFile,
            retentionMonths: COMPLETED_RETENTION_MONTHS
        });
    } catch (error) {
        console.error(`Appointment archive could not be saved (${error.code || 'archive error'}).`);
        return sendJson(response, 500, { success: false, message: 'The appointment could not be archived. Refresh and try again.' });
    } finally {
        appointmentsBeingCompleted.delete(appointmentId);
    }
}

async function handleDoctorApi(request, response, url) {
    if (url.pathname === '/api/doctor/session') {
        if (request.method !== 'GET') {
            response.writeHead(405, { Allow: 'GET' });
            return response.end('Method Not Allowed');
        }
        return sendJson(response, 200, { success: true, authenticated: Boolean(getDoctorSession(request)) });
    }
    if (url.pathname === '/api/doctor/login') {
        if (request.method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' });
            return response.end('Method Not Allowed');
        }
        return doctorLogin(request, response);
    }
    if (url.pathname === '/api/doctor/logout') {
        if (request.method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' });
            return response.end('Method Not Allowed');
        }
        return doctorLogout(request, response);
    }
    if (url.pathname === '/api/doctor/appointments') {
        if (request.method !== 'GET') {
            response.writeHead(405, { Allow: 'GET' });
            return response.end('Method Not Allowed');
        }
        return listDoctorAppointments(request, response);
    }
    const confirmMatch = url.pathname.match(/^\/api\/doctor\/appointments\/([a-f\d-]{36})\/confirm$/i);
    if (confirmMatch) {
        if (request.method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' });
            return response.end('Method Not Allowed');
        }
        return confirmDoctorAppointment(request, response, confirmMatch[1]);
    }
    const completeMatch = url.pathname.match(/^\/api\/doctor\/appointments\/([a-f\d-]{36})\/complete$/i);
    if (completeMatch) {
        if (request.method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' });
            return response.end('Method Not Allowed');
        }
        return completeDoctorAppointment(request, response, completeMatch[1]);
    }
    return sendJson(response, 404, { success: false, message: 'Doctor portal endpoint not found.' });
}

const contentTypes = {
    '.css': 'text/css; charset=utf-8',
    '.gif': 'image/gif',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
};

function serveStatic(request, response, pathname) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' });
        return response.end('Method Not Allowed');
    }

    let decodedPath;
    try {
        decodedPath = decodeURIComponent(pathname);
    } catch {
        response.writeHead(400);
        return response.end('Bad Request');
    }
    if (decodedPath.split('/').some((part) => part.startsWith('.') && part.length > 1)) {
        response.writeHead(404);
        return response.end('Not Found');
    }

    const requested = decodedPath === '/' ? '/index.html' : decodedPath;
    const filePath = path.resolve(SITE_ROOT, `.${requested}`);
    if (filePath !== SITE_ROOT && !filePath.startsWith(`${SITE_ROOT}${path.sep}`)) {
        response.writeHead(403);
        return response.end('Forbidden');
    }

    fs.stat(filePath, (statError, stats) => {
        if (statError || !stats.isFile()) {
            response.writeHead(404);
            return response.end('Not Found');
        }
        response.writeHead(200, {
            'Content-Type': contentTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
            'Content-Length': stats.size,
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff'
        });
        if (request.method === 'HEAD') return response.end();
        fs.createReadStream(filePath).pipe(response);
    });
}

const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/api/doctor/')) {
        return handleDoctorApi(request, response, url).catch((error) => {
            console.error(`Doctor portal request failed (${error.code || 'server error'}).`);
            if (!response.headersSent) {
                return sendJson(response, 500, { success: false, message: 'The doctor portal could not complete this request.' });
            }
            response.end();
        });
    }
    if (url.pathname === '/api/appointment-sms') {
        if (request.method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' });
            return response.end('Method Not Allowed');
        }
        return sendAppointmentSms(request, response);
    }
    if (url.pathname === '/api/booking-follow-up') {
        if (request.method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' });
            return response.end('Method Not Allowed');
        }
        return sendBookingFollowUp(request, response);
    }
    return serveStatic(request, response, url.pathname);
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => {
    console.log(`Clinic site server listening at http://${host}:${port}`);
    pruneCompletedAppointments().catch((error) => {
        console.error(`Completed appointment retention cleanup failed (${error.code || 'cleanup error'}).`);
    });
    const archiveCleanupTimer = setInterval(() => {
        pruneCompletedAppointments().catch((error) => {
            console.error(`Completed appointment retention cleanup failed (${error.code || 'cleanup error'}).`);
        });
    }, 6 * 60 * 60 * 1000);
    archiveCleanupTimer.unref();
});
