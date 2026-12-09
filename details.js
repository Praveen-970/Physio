const detailPages = {
    'doctor-ashok-kumar': {
        category: 'Our Doctors',
        title: 'Dr. Ashok Kumar',
        icon: 'fa-user-doctor',
        description: 'Senior Physiotherapist (PT). With over a decade of experience in orthopedic rehabilitation and sports injuries, Dr. Ashok specializes in advanced manual therapies to ensure rapid and sustainable recovery.'
    },
    'doctor-teja-sri': {
        category: 'Our Doctors',
        title: 'Dr. Teja Sri',
        icon: 'fa-user-doctor',
        description: "Consultant Physiotherapist (PT). Dr. Teja is an expert in neuro-muscular rehabilitation and women's health physiotherapy. She adopts a holistic approach tailored to each patient's lifestyle and goals."
    },
    'electrotherapy': {
        category: 'Treatment', title: 'Electrotherapy', icon: 'fa-bolt',
        description: 'Therapist-guided electrical treatment selected to help manage pain or support muscle activity.',
        backgroundImages: ['Electrotherapy1.png', 'Electrotherapy2.png', 'Electrotherapy3.png', 'electrotherapy-examples.gif']
    },
    'manual-mobilization': {
        category: 'Treatment', title: 'Manual Mobilization', icon: 'fa-hands',
        description: 'Gentle hands-on joint movements to support mobility as part of rehabilitation.',
        backgroundImages: ['Manual Mobilization1.png', 'Manual Mobilization2.png', 'Manual Mobilization3.png', 'Manual Mobilization4.png']
    },
    'gait-training': {
        category: 'Treatment', title: 'Gait Training', icon: 'fa-person-walking',
        description: 'Guided walking practice focused on walking pattern, balance, and mobility.',
        backgroundImages: ['Gait Training1.png', 'Gait Training2.png', 'Gait Training3.png', 'Gait Training4.png']
    },
    'static-cycling': {
        category: 'Treatment', title: 'Static Cycling', icon: 'fa-person-biking',
        description: 'Stationary cycling at a comfortable, therapist-guided pace for movement and fitness.',
        backgroundImages: ['Shoulder Wheel and Pulley Exercises1.png']
    },
    'shoulder-wheel-pulley-exercises': {
        category: 'Treatment', title: 'Shoulder Wheel and Pulley Exercises', icon: 'fa-dharmachakra',
        description: 'Assisted shoulder movements to practise comfortable reach and range of motion.',
        backgroundImages: ['Shoulder Wheel and Pulley Exercises1.png', 'Shoulder Wheel and Pulley Exercises2.png', 'Shoulder Wheel and Pulley Exercises3.png', 'Shoulder Wheel and Pulley Exercises4.png']
    },
    'certificate-1': { category: 'Certifications', title: 'Certificate 1', icon: 'fa-certificate', placeholder: true },
    'certificate-2': { category: 'Certifications', title: 'Certificate 2', icon: 'fa-certificate', placeholder: true },
    'certificate-3': { category: 'Certifications', title: 'Certificate 3', icon: 'fa-certificate', placeholder: true },
    'certificate-4': { category: 'Certifications', title: 'Certificate 4', icon: 'fa-certificate', placeholder: true }
};

const itemKey = new URLSearchParams(window.location.search).get('item');
const page = detailPages[itemKey];
const description = document.getElementById('detail-description');
const note = document.getElementById('detail-note');
const category = document.getElementById('detail-category');
const title = document.getElementById('detail-title');
const icon = document.getElementById('detail-icon');
const backLink = document.getElementById('back-link');
const backLinkBottom = document.getElementById('back-link-bottom');
const bookAppointmentLink = document.getElementById('book-appointment-link');
const treatmentBackground = document.getElementById('treatment-background');

if (page) {
    document.title = `${page.title} | Relief Physiotherapy Centre`;
    category.textContent = page.category;
    if (page.backgroundImages?.length && treatmentBackground) {
        document.body.classList.add('treatment-background-page');
        const isSingleImage = page.backgroundImages.length === 1;
        treatmentBackground.classList.toggle('treatment-background--single', isSingleImage);
        treatmentBackground.classList.remove('hidden');

        page.backgroundImages.forEach((imagePath) => {
            const image = document.createElement('img');
            image.src = new URL(imagePath, document.baseURI).href;
            image.alt = '';
            treatmentBackground.appendChild(image);
        });

        note.textContent = isSingleImage
            ? 'A treatment reference photo is shown in the background.'
            : 'The background cycles through photos of this treatment.';
        note.classList.remove('hidden');
    }
    title.textContent = page.title;
    icon.className = `fa-solid ${page.icon} text-2xl`;

    if (page.placeholder) {
        description.textContent = 'This certificate placeholder is ready for the verified certificate image and its details.';
        note.textContent = 'Add the certificate name, issuing organization, and image before publishing this information.';
        note.classList.remove('hidden');
    } else {
        description.textContent = page.description;
    }

    const backTarget = page.category === 'Our Doctors' ? 'doctors' : page.category === 'Treatment' ? 'treatments' : 'certificates';
    backLink.href = `index.html#${backTarget}`;
    backLinkBottom.href = `index.html#${backTarget}`;

    if (page.category === 'Treatment' && bookAppointmentLink) {
        const bookingUrl = new URL('index.html', window.location.href);
        bookingUrl.searchParams.set('treatment', page.title);
        bookingUrl.hash = 'booking';
        bookAppointmentLink.href = bookingUrl.href;
    }
} else {
    document.title = 'Page Not Found | Relief Physiotherapy Centre';
    category.textContent = 'Page not found';
    title.textContent = 'This page is unavailable';
    description.textContent = 'The page link may be incomplete. Return to the overview to choose another profile, treatment, or certificate.';
    icon.className = 'fa-solid fa-circle-exclamation text-2xl';
}
