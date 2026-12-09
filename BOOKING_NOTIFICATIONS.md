# Booking email and calendar setup

The booking form emails the clinic first, then saves the request in a private local store for the doctor portal. When the credentials below are configured, the server also sends a receipt to the patient and creates a one-hour, tentative Google Calendar event. The event invites the clinic and patient, with an email reminder 24 hours before and a popup reminder 30 minutes before. The event is marked as pending clinic confirmation.

## Doctor confirmation portal

1. Set `DOCTOR_DASHBOARD_PASSWORD` in the private `.env` file to a unique password at least 12 characters long (16 or more is recommended).
2. Open `/doctor.html` and sign in with that password. New booking requests appear in **Pending confirmation**.
3. Select **Confirm and email patient** to send the patient a confirmation email. The portal changes the request to confirmed and updates the Google Calendar event when one was created. It uses Resend when configured; otherwise it sends through the existing FormSubmit clinic address and copies the patient using FormSubmit's `_cc` field.

The server stores the minimum appointment details needed by the portal in `.private/appointments.json`. That directory is excluded from version control and is not served as a public file. Back up and protect the server disk; for a hosted site, use persistent private storage and HTTPS. Existing requests made before the portal is enabled are not imported into the list.

## Patient booking receipt

The initial booking receipt is optional. To enable it, create a Resend account, verify a domain you control, create an API key, and add these values to the private `.env` file:

   - `RESEND_API_KEY`
   - `BOOKING_EMAIL_FROM`, using an address on the verified domain, for example `Relief Physiotherapy Centre <appointments@yourdomain.com>`.

Resend requires a verified sender domain and accepts the email using its server-side API. See [Resend's send email API](https://resend.com/docs/api-reference/emails/send-email) and [verified domains](https://resend.com/docs/dashboard/domains/introduction).

The doctor-confirmation message does not require Resend: by default, it uses the same FormSubmit clinic email address as the booking form and copies the confirmation to the patient's email. Set `CLINIC_BOOKING_EMAIL` only if the form's clinic recipient changes. FormSubmit supports CC recipients with its `_cc` field; see [FormSubmit documentation](https://formsubmit.co/documentation).

## Google Calendar invitations

1. In Google Cloud, enable the Google Calendar API and configure OAuth for the Google account that owns the clinic calendar.
2. Authorize the server with the `https://www.googleapis.com/auth/calendar.events` scope and offline access. Store the OAuth client ID, client secret, and refresh token in `.env` as `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and `GOOGLE_OAUTH_REFRESH_TOKEN`.
3. Set `CALENDAR_DOCTOR_EMAIL` to the doctor's Google account email. It defaults to Dr. Ashok Kumar's contact email listed on the website (`ashok_kumarsamala@yahoo.com`). Set `GOOGLE_CALENDAR_ID` to `primary` or the ID of the clinic calendar shared with the authorized account.

The server creates the event on the authorized account's calendar and sends Google Calendar invitations to the doctor and patient email addresses. Google sends notifications to all attendees when the event is created; whether an invite appears automatically in each guest's calendar also depends on that guest's Calendar settings. See [Google's event creation guide](https://developers.google.com/workspace/calendar/api/guides/create-events), [reminder settings](https://developers.google.com/workspace/calendar/api/concepts/reminders), and [OAuth offline access](https://developers.google.com/identity/protocols/oauth2/web-server).

## Run the site

Copy `.env.example` to `.env`, add the credentials above, and run `npm start` from this folder. Open `http://127.0.0.1:3000` so the form and server endpoints share the same origin. Do not put Resend or Google credentials in `script.js` or any other browser file. For deployment, configure the same values as private server environment variables.

If the Resend or Calendar credentials are missing or rejected, the clinic booking email and doctor portal request still go through. The success message reports if the patient's initial receipt or calendar invitation could not be sent. The doctor portal keeps a request pending if it cannot send the doctor's confirmation email. Use HTTPS for public deployment; the local `127.0.0.1` development server uses HTTP.
