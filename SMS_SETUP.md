# Appointment SMS setup

The booking form continues to email the clinic first. After that email succeeds, the server submits a short appointment alert by SMS to the configured doctor recipient. The SMS includes the patient's name, callback number, requested date and time, and service type. It omits the patient's symptoms and home address; the doctor can read the full booking email.

## Configure Twilio

1. Install Node.js 18 or later.
2. Copy `.env.example` to `.env` in this folder.
3. Set `DOCTOR_SMS_TO` to the doctor's number in E.164 format. Fill in `TWILIO_ACCOUNT_SID` and either a restricted `TWILIO_API_KEY_SID`/`TWILIO_API_KEY_SECRET` pair or `TWILIO_AUTH_TOKEN`. Also set either `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_FROM_NUMBER` from a Twilio account configured to send SMS to India.
4. If using a domestic India route, complete the required DLT registration and approved sender/template setup, then set both `TWILIO_DLT_PE_ID` and `TWILIO_DLT_TEMPLATE_ID` to the approved values. Twilio's current India guidance describes the international and domestic routes and their different registration requirements: [India SMS guidelines](https://www.twilio.com/en-us/guidelines/in/sms).
5. In Terminal, run `npm start` from this folder and open `http://127.0.0.1:3000`. Do not open the site as a `file://` URL or through a separate static-only server, because those do not run the SMS endpoint.

The server uses Node's built-in modules, so no `npm install` is needed. `.env` is excluded from version control. Never paste Twilio secrets into `script.js`, commit them, or send them in chat.

For a public deployment, deploy this Node server so it serves both the site and `/api/appointment-sms` from the same origin, and put the Twilio values and `DOCTOR_SMS_TO` in the host's secret environment settings. A static-only host cannot send SMS by itself. Twilio's REST API requires a server-side authenticated request and an E.164 destination number; see the [Messages API](https://www.twilio.com/docs/messaging/api/message-resource) and [credential security guidance](https://www.twilio.com/docs/usage/secure-credentials).
