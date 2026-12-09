document.addEventListener('DOMContentLoaded', () => {
    const loginPanel = document.getElementById('login-panel');
    const loginForm = document.getElementById('doctor-login-form');
    const loginButton = document.getElementById('login-button');
    const loginError = document.getElementById('login-error');
    const dashboard = document.getElementById('doctor-dashboard');
    const portalMessage = document.getElementById('portal-message');
    const pendingList = document.getElementById('pending-appointments');
    const confirmedList = document.getElementById('confirmed-appointments');
    const emptyPending = document.getElementById('empty-pending');
    const emptyConfirmed = document.getElementById('empty-confirmed');

    const showPortalMessage = (message, isError = false) => {
        portalMessage.textContent = message;
        portalMessage.className = `mb-5 rounded-lg px-4 py-3 text-sm ${isError ? 'bg-red-50 text-red-800' : 'bg-green-50 text-green-800'}`;
    };

    const showDashboard = () => {
        loginPanel.classList.add('hidden');
        dashboard.classList.remove('hidden');
    };

    const showLogin = () => {
        dashboard.classList.add('hidden');
        loginPanel.classList.remove('hidden');
    };

    const makeDetail = (label, value) => {
        const row = document.createElement('p');
        row.className = 'text-sm text-slate-600';
        const strong = document.createElement('strong');
        strong.className = 'text-slate-800';
        strong.textContent = `${label}: `;
        row.append(strong, document.createTextNode(value || '—'));
        return row;
    };

    const formatDate = (dateValue) => {
        const [year, month, day] = dateValue.split('-').map(Number);
        return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
            .format(new Date(Date.UTC(year, month - 1, day, 12)));
    };

    const makeAppointmentCard = (appointment, isPending) => {
        const card = document.createElement('article');
        card.className = 'rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm';

        const heading = document.createElement('h3');
        heading.className = 'text-lg font-bold mb-3';
        heading.textContent = appointment.name;

        const details = document.createElement('div');
        details.className = 'grid gap-2 sm:grid-cols-2';
        details.append(
            makeDetail('Date', formatDate(appointment.preferredDate)),
            makeDetail('Time', `${appointment.preferredTime} IST`),
            makeDetail('Patient email', appointment.email),
            makeDetail('Phone', appointment.phone),
            makeDetail('Service', appointment.serviceType),
            makeDetail('Treatment', appointment.treatment),
            makeDetail('Patient concerns', appointment.concerns),
            makeDetail('Home address', appointment.patientLocation)
        );
        card.append(heading, details);

        const footer = document.createElement('div');
        footer.className = 'mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 pt-4';
        const status = document.createElement('p');
        status.className = `text-sm font-semibold ${isPending ? 'text-amber-700' : 'text-green-700'}`;
        status.textContent = isPending ? 'Waiting for doctor confirmation' : 'Confirmed';
        footer.append(status);

        if (isPending) {
            const confirmButton = document.createElement('button');
            confirmButton.type = 'button';
            confirmButton.className = 'rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold px-4 py-2.5 transition-colors';
            confirmButton.textContent = 'Confirm and email patient';
            confirmButton.addEventListener('click', async () => {
                confirmButton.disabled = true;
                confirmButton.textContent = 'Sending confirmation…';
                portalMessage.classList.add('hidden');
                try {
                    const response = await fetch(`/api/doctor/appointments/${encodeURIComponent(appointment.id)}/confirm`, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                        body: '{}'
                    });
                    const result = await response.json().catch(() => ({}));
                    if (response.status === 401) {
                        showLogin();
                        loginError.textContent = 'Your session expired. Please sign in again.';
                        loginError.classList.remove('hidden');
                        throw new Error('Your session expired. Please sign in again.');
                    }
                    if (!response.ok || result.success !== true) {
                        throw new Error(result.message || 'The appointment could not be confirmed.');
                    }
                    showPortalMessage(result.calendarUpdated
                        ? 'Appointment confirmed. The patient email and calendar update were sent.'
                        : 'Appointment confirmed and the patient email was sent. The calendar event could not be updated.');
                    try {
                        await loadAppointments();
                    } catch {
                        showPortalMessage('The appointment is confirmed and the patient email was sent, but the list could not refresh. Use Refresh to reload it.', true);
                    }
                } catch (error) {
                    showPortalMessage(error.message || 'The appointment could not be confirmed.', true);
                    confirmButton.disabled = false;
                    confirmButton.textContent = 'Confirm and email patient';
                }
            });
            footer.append(confirmButton);
        } else if (appointment.calendarUpdated) {
            const calendarStatus = document.createElement('span');
            calendarStatus.className = 'text-sm text-green-700';
            calendarStatus.textContent = 'Calendar updated';
            footer.append(calendarStatus);
        }
        card.append(footer);
        return card;
    };

    async function loadAppointments() {
        const response = await fetch('/api/doctor/appointments', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        const result = await response.json().catch(() => ({}));
        if (response.status === 401) {
            showLogin();
            return;
        }
        if (!response.ok || result.success !== true) {
            throw new Error(result.message || 'Appointments could not be loaded.');
        }

        pendingList.replaceChildren();
        confirmedList.replaceChildren();
        const pending = result.appointments.filter((appointment) => appointment.status === 'pending');
        const confirmed = result.appointments.filter((appointment) => appointment.status === 'confirmed');
        pending.forEach((appointment) => pendingList.append(makeAppointmentCard(appointment, true)));
        confirmed.forEach((appointment) => confirmedList.append(makeAppointmentCard(appointment, false)));
        emptyPending.classList.toggle('hidden', pending.length > 0);
        emptyConfirmed.classList.toggle('hidden', confirmed.length > 0);
    }

    loginForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        loginError.classList.add('hidden');
        loginButton.disabled = true;
        loginButton.textContent = 'Signing in…';
        try {
            const response = await fetch('/api/doctor/login', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ password: new FormData(loginForm).get('password') })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || result.success !== true) throw new Error(result.message || 'Sign-in failed.');
            loginForm.reset();
            showDashboard();
            try {
                await loadAppointments();
            } catch (error) {
                showPortalMessage(error.message || 'Appointments could not be loaded.', true);
            }
        } catch (error) {
            loginError.textContent = error.message || 'Sign-in failed. Please try again.';
            loginError.classList.remove('hidden');
        } finally {
            loginButton.disabled = false;
            loginButton.textContent = 'Sign in';
        }
    });

    document.getElementById('refresh-appointments').addEventListener('click', async () => {
        try {
            await loadAppointments();
            portalMessage.classList.add('hidden');
        } catch (error) {
            showPortalMessage(error.message || 'Appointments could not be loaded.', true);
        }
    });

    document.getElementById('doctor-logout').addEventListener('click', async () => {
        await fetch('/api/doctor/logout', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: '{}'
        }).catch(() => {});
        showLogin();
        portalMessage.classList.add('hidden');
    });

    window.setInterval(() => {
        if (!dashboard.classList.contains('hidden')) {
            loadAppointments().catch((error) => console.warn('Appointment list refresh failed:', error));
        }
    }, 15000);

    fetch('/api/doctor/session', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then((response) => response.json())
        .then(async (result) => {
            if (!result.authenticated) return;
            showDashboard();
            try {
                await loadAppointments();
            } catch (error) {
                showPortalMessage(error.message || 'Appointments could not be loaded.', true);
            }
        })
        .catch(() => {});
});
