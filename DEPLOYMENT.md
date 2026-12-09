# Public hosting

The project is prepared for a Render Node web service using `render.yaml`. It selects Singapore, binds the server to the public interface, trusts Render's HTTPS proxy headers, and mounts a 1 GB persistent disk at `.private` so appointment requests survive deploys and restarts.

## Deploy with Render

1. Use the existing `Praveen-970/Physio` GitHub repository. The `.gitignore` excludes `.env`, `.private/appointments.json`, `node_modules`, and `.DS_Store`; do not force-add those files. Existing local appointment records and credentials are intentionally not copied to the host. The hosted portal starts with an empty appointment list.
2. In Render, connect the GitHub repository and create a Blueprint from `render.yaml`.
3. When Render prompts for `DOCTOR_DASHBOARD_PASSWORD` and `DOCTOR_SMS_TO`, enter them as private environment values. Add any other service secrets (Twilio, Resend, or Google OAuth) in Render's environment settings if those notifications are needed.
4. Deploy. Render provides an HTTPS `onrender.com` address; a custom domain can be connected later.

The project source can be public in GitHub, but all passwords, phone numbers, API credentials, and appointment records must remain in private environment settings or the ignored `.private` directory.

## Hosting cost and storage

The manifest uses Render's smallest paid web plan and a 1 GB persistent disk. The current listed rates are about **$7/month** for the web instance plus **$0.25/month** for the disk, before taxes or other usage. Render's free web services use ephemeral filesystems and do not support persistent disks, so they would lose the doctor portal's booking records after a restart or deploy.

See [Render's web service guide](https://render.com/docs/web-services), [persistent disk guide](https://render.com/docs/disks), and [pricing](https://render.com/pricing).
