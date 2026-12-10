document.addEventListener('DOMContentLoaded', () => {
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const mobileMenu = document.getElementById('mobile-menu');

    if (mobileMenuBtn && mobileMenu) {
        const setMenuOpen = (isOpen) => {
            mobileMenu.classList.toggle('hidden', !isOpen);
            mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
            mobileMenuBtn.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
        };

        mobileMenuBtn.addEventListener('click', () => {
            setMenuOpen(mobileMenu.classList.contains('hidden'));
        });

        mobileMenu.querySelectorAll('a').forEach((link) => {
            link.addEventListener('click', () => setMenuOpen(false));
        });
    }

    const navbar = document.getElementById('navbar');
    if (navbar) {
        const updateNavbarShadow = () => {
            navbar.classList.toggle('shadow-md', window.scrollY > 20);
        };
        window.addEventListener('scroll', updateNavbarShadow, { passive: true });
        updateNavbarShadow();
    }

    const heroBg = document.getElementById('hero-bg');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion) {
        let backgroundFrame = null;
        const updateBackgroundParallax = () => {
            if (backgroundFrame !== null) return;
            backgroundFrame = window.requestAnimationFrame(() => {
                backgroundFrame = null;
                const offset = -Math.min(window.scrollY * 0.12, window.innerHeight * 0.12);
                const scale = 1 - Math.min(window.scrollY * 0.000006, 0.025);
                document.body.style.setProperty('--background-scroll-offset', `${offset}px`);
                document.body.style.setProperty('--background-scale', String(scale));
                if (heroBg) {
                    heroBg.style.transform = `translate3d(0, ${window.scrollY * 0.25}px, 0)`;
                }
            });
        };

        window.addEventListener('scroll', updateBackgroundParallax, { passive: true });
        window.addEventListener('resize', updateBackgroundParallax);
        updateBackgroundParallax();
    }

    const alertModal = document.getElementById('custom-alert');
    const alertMsg = document.getElementById('custom-alert-message');
    const alertBox = document.getElementById('custom-alert-box');
    const closeAlert = document.getElementById('close-alert');

    const closeDateAlert = () => {
        if (!alertModal || !alertBox) return;
        alertBox.classList.remove('scale-100');
        alertBox.classList.add('scale-95');
        window.setTimeout(() => {
            alertModal.classList.remove('flex');
            alertModal.classList.add('hidden');
        }, 300);
    };

    const showDateAlert = (message) => {
        if (!alertModal || !alertMsg || !alertBox) return;
        alertMsg.textContent = message;
        alertModal.classList.remove('hidden');
        alertModal.classList.add('flex');
        window.setTimeout(() => {
            alertBox.classList.remove('scale-95');
            alertBox.classList.add('scale-100');
        }, 10);
    };

    closeAlert?.addEventListener('click', closeDateAlert);
    alertModal?.addEventListener('click', (event) => {
        if (event.target === alertModal) closeDateAlert();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && alertModal?.classList.contains('flex')) closeDateAlert();
    });

    const dateInput = document.getElementById('preferred_date');
    const timeSelect = document.getElementById('preferred_time');
    const timeAvailabilityMessage = document.getElementById('time-availability-message');

    const getLocalDateString = (date) => [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');

    const updateTimeAvailability = () => {
        if (!dateInput || !timeSelect) return;

        const now = new Date();
        const today = getLocalDateString(now);
        const selectedDate = dateInput.value;
        dateInput.min = today;
        let availableCount = 0;

        Array.from(timeSelect.options).forEach((option) => {
            if (!option.value) return;
            const baseLabel = option.dataset.baseLabel || option.textContent;
            option.dataset.baseLabel = baseLabel;
            let timeHasPassed = false;

            if (selectedDate && selectedDate < today) {
                timeHasPassed = true;
            } else if (selectedDate === today) {
                const match = option.value.match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
                if (match) {
                    let hours = Number(match[1]) % 12;
                    if (match[3] === 'PM') hours += 12;
                    const slotTime = new Date(`${selectedDate}T00:00:00`);
                    slotTime.setHours(hours, Number(match[2]), 0, 0);
                    timeHasPassed = slotTime <= now;
                }
            }

            option.disabled = timeHasPassed;
            option.textContent = timeHasPassed ? `${baseLabel} — time passed` : baseLabel;
            if (!timeHasPassed) availableCount += 1;
            if (timeHasPassed && timeSelect.value === option.value) timeSelect.value = '';
        });

        if (timeAvailabilityMessage) {
            const noTimesLeftToday = selectedDate === today && availableCount === 0;
            timeAvailabilityMessage.textContent = noTimesLeftToday
                ? 'All appointment times for today have passed. Please choose another date.'
                : '';
            timeAvailabilityMessage.classList.toggle('hidden', !noTimesLeftToday);
        }
    };

    if (dateInput) {
        dateInput.addEventListener('change', () => {
            if (dateInput.value) {
                const selectedDate = new Date(`${dateInput.value}T00:00:00`);
                if (selectedDate.getDay() === 0) {
                    showDateAlert('Our clinic is closed on Sundays. Please select a different day for your appointment.');
                    dateInput.value = '';
                }
            }
            updateTimeAvailability();
        });
        updateTimeAvailability();
        window.setInterval(updateTimeAvailability, 30000);
    }

    // 4.5. Show/hide the location field for home service and fetch GPS
    const serviceType = document.getElementById('service_type');
    const locationField = document.getElementById('location-field');
    const patientLocation = document.getElementById('patient_location');
    const getLocationButton = document.getElementById('get-location-btn');
    const locationStatus = document.getElementById('location-status');
    const locationMapLink = document.getElementById('location-map-link');
    const phoneInput = document.getElementById('phone');
    const treatmentSelect = document.getElementById('treatment');

    phoneInput?.addEventListener('input', () => {
        const digitsOnly = phoneInput.value.replace(/\D/g, '').slice(0, 10);
        if (phoneInput.value !== digitsOnly) phoneInput.value = digitsOnly;
    });

    const updateLocationMapLink = () => {
        if (!patientLocation || !locationMapLink) return;
        const location = patientLocation.value.trim();
        if (!location) {
            locationMapLink.classList.add('hidden');
            locationMapLink.removeAttribute('href');
            return;
        }
        const knownMapsLink = /^https?:\/\/(?:maps\.google\.com\/|(?:www\.)?google\.com\/maps\/|maps\.app\.goo\.gl\/)/i.test(location);
        locationMapLink.href = knownMapsLink ? location : `https://maps.google.com/?q=${encodeURIComponent(location)}`;
        locationMapLink.classList.remove('hidden');
    };

    patientLocation?.addEventListener('input', updateLocationMapLink);

    if (serviceType && locationField && patientLocation) {
        const updateLocationField = () => {
            const isHomeService = serviceType.value === 'home';
            locationField.classList.toggle('hidden', !isHomeService);
            patientLocation.disabled = !isHomeService;
            patientLocation.required = isHomeService;
            if (!isHomeService) {
                patientLocation.value = '';
                if (locationStatus) {
                    locationStatus.textContent = '';
                    locationStatus.classList.add('hidden');
                }
                updateLocationMapLink();
            }
        };

        serviceType.addEventListener('change', updateLocationField);
        updateLocationField();
    }

    getLocationButton?.addEventListener('click', () => {
        if (!patientLocation || !locationStatus) return;

        if (!navigator.geolocation) {
            locationStatus.textContent = 'Location sharing is not supported by this browser. Please enter your address.';
            locationStatus.classList.remove('hidden');
            return;
        }

        getLocationButton.disabled = true;
        locationStatus.textContent = 'Requesting your location…';
        locationStatus.classList.remove('hidden');

        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                const mapUrl = `https://maps.google.com/?q=${coords.latitude},${coords.longitude}`;
                patientLocation.value = mapUrl;
                updateLocationMapLink();
                locationStatus.textContent = 'Home location added. Use the map link above to check the pin before submitting.';
                getLocationButton.disabled = false;
            },
            (error) => {
                const messages = {
                    1: 'Location permission was denied. Please enter your address instead.',
                    2: 'Your location could not be determined. Please try again or enter your address.',
                    3: 'Location request timed out. Please try again or enter your address.'
                };
                locationStatus.textContent = messages[error.code] || 'Unable to get your location. Please enter your address.';
                getLocationButton.disabled = false;
            },
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
        );
    });

    // 5. Form submission handling via FormSubmit AJAX
    const bookingForm = document.getElementById('booking-form');
    const formSuccess = document.getElementById('form-success');
    const formSuccessMessage = document.getElementById('form-success-message');
    const formError = document.getElementById('form-error');
    const selectedTreatment = new URLSearchParams(window.location.search).get('treatment');
    const treatmentNames = new Set([
        'Electrotherapy',
        'Manual Mobilization',
        'Gait Training',
        'Static Cycling',
        'Shoulder Wheel and Pulley Exercises'
    ]);
    const concernsField = bookingForm?.elements.namedItem('concerns');

    if (treatmentNames.has(selectedTreatment)) {
        if (treatmentSelect) treatmentSelect.value = selectedTreatment;
        if (concernsField && !concernsField.value.trim()) concernsField.value = selectedTreatment;
    }

    if (bookingForm) {
        bookingForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            const submitButton = bookingForm.querySelector('button[type="submit"]');
            if (!submitButton) return;

            const originalText = submitButton.innerHTML;
            const bookingDetails = Object.fromEntries(new FormData(bookingForm).entries());
            submitButton.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i> Sending...';
            submitButton.disabled = true;
            if (formError) formError.classList.add('hidden');

            try {
                const followUpResponse = await fetch('/api/booking-follow-up', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                    body: JSON.stringify(bookingDetails)
                });
                const followUpResult = await followUpResponse.json().catch(() => ({}));
                if (!followUpResponse.ok || followUpResult.success !== true || followUpResult.doctorPortalSaved !== true) {
                    throw new Error(followUpResult.message || 'The booking could not be saved. Please try again.');
                }
                const clinicEmailSent = followUpResult.clinicEmailSent === true;
                const patientEmailSent = followUpResult.patientEmailSent === true;
                const calendarInviteCreated = followUpResult.calendarInviteCreated === true;

                let smsSent = false;
                try {
                    const smsResponse = await fetch('/api/appointment-sms', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                        body: JSON.stringify(bookingDetails)
                    });
                    const smsResult = await smsResponse.json().catch(() => ({}));
                    if (!smsResponse.ok || smsResult.success !== true) {
                        throw new Error(smsResult.message || 'The SMS notification could not be submitted.');
                    }
                    smsSent = true;
                } catch (smsError) {
                    console.error('Booking email sent, but SMS notification failed:', smsError);
                }

                bookingForm.reset();
                locationField?.classList.add('hidden');
                if (patientLocation) {
                    patientLocation.required = false;
                    patientLocation.disabled = true;
                }
                locationStatus?.classList.add('hidden');
                updateLocationMapLink();
                if (formSuccessMessage) {
                    const messages = [clinicEmailSent
                        ? 'Your appointment request was emailed to the clinic.'
                        : 'Your request is saved in the doctor portal, but the clinic email could not be sent. Please call the clinic to confirm receipt.'];
                    messages.push(patientEmailSent
                        ? 'A booking receipt was sent to your email.'
                        : 'You will receive a confirmation email after the doctor reviews your request.');
                    messages.push(calendarInviteCreated
                        ? 'A Google Calendar invitation was sent to you and the clinic.'
                        : 'A Google Calendar invitation could not be created; please confirm the appointment with the clinic.');
                    messages.push(smsSent
                        ? 'The doctor SMS alert was submitted.'
                        : 'The doctor SMS alert could not be sent.');
                    formSuccessMessage.textContent = messages.join(' ');
                }
                formSuccess?.classList.remove('hidden');
                window.setTimeout(() => formSuccess?.classList.add('hidden'), 7000);
            } catch (error) {
                console.error('Booking request failed:', error);
                if (formError) {
                    formError.textContent = 'We could not send your request. Please try again or contact the clinic directly.';
                    formError.classList.remove('hidden');
                }
            } finally {
                submitButton.innerHTML = originalText;
                submitButton.disabled = false;
            }
        });
    }
});
