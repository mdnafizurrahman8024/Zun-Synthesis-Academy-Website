(function (global) {
  'use strict';

  var STORAGE_KEY = 'zsa-lang';
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, SVG: 1, CODE: 1, PRE: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, OPTION: 1 };
  var TO_BN_DIGIT = { '0': '০', '1': '১', '2': '২', '3': '৩', '4': '৪', '5': '৫', '6': '৬', '7': '৭', '8': '৮', '9': '৯' };

  function bnDigits(s) {
    return String(s).replace(/[0-9]/g, function (d) { return TO_BN_DIGIT[d] || d; });
  }

  // Exact string lookup (whitespace-normalized keys)
  var EXACT_BN = {
    // Shared Navbar / Footer / Navigation
    'ZUN SYNTHESIS': 'ZUN SYNTHESIS',
    'ACADEMY': 'ACADEMY',
    'Home': 'হোম',
    'Certificates': 'সার্টিফিকেট',
    'Verify': 'যাচাই করুন',
    'Verify Certificate': 'সার্টিফিকেট যাচাই',
    'Statistics': 'পরিসংখ্যান',
    'News': 'সংবাদ',
    'Programs': 'প্রোগ্রামসমূহ',
    'Contact': 'যোগাযোগ',
    'Community': 'কমিউনিটি',
    'About': 'সম্পর্কে',
    'About Us': 'আমাদের সম্পর্কে',
    'Student Feedback & Reviews': 'শিক্ষার্থীদের মতামত ও রিভিউ',
    'Partners & Collaborations': 'পার্টনার ও সহযোগিতা',
    'Partners': 'পার্টনার',
    'Reviews': 'রিভিউ',
    'Privacy Policy': 'প্রাইভেসি পলিসি',
    'Privacy': 'প্রাইভেসি',
    'Terms of Service': 'সেবার শর্তাবলী',
    'Terms & Conditions': 'শর্তাবলী',
    'Terms': 'শর্তাবলী',
    'More': 'আরও',
    'Join Now': 'যোগ দিন',
    'Account': 'অ্যাকাউন্ট',
    'Dashboard': 'ড্যাশবোর্ড',
    'My Dashboard': 'আমার ড্যাশবোর্ড',
    'My Enrollments': 'আমার এনরোলমেন্ট',
    'My Certificates': 'আমার সার্টিফিকেট',
    'Profile': 'প্রোফাইল',
    'Log Out': 'লগ আউট',
    'Sign Out': 'সাইন আউট',
    'Academy website': 'একাডেমি ওয়েবসাইট',
    '← Back to academy': '← একাডেমিতে ফিরুন',
    '← Home': '← হোম',
    '© 2026 Zun Synthesis Academy. All rights reserved.': '© ২০২৬ Zun Synthesis Academy। সর্বস্বত্ব সংরক্ষিত।',
    'Developed for Md. Nafizur Rahman': 'মো. নাফিজুর রহমানের জন্য নির্মিত',

    // Hero & Home
    'EDUCATION • RESEARCH • SKILLS': 'শিক্ষা • গবেষণা • দক্ষতা',
    'A premium educational platform integrating traditional biological sciences with modern computational power, data analytics, and global opportunities.': 'প্রথাগত জীববিজ্ঞানের সাথে আধুনিক কম্পিউটেশনাল শক্তি, ডেটা অ্যানালিটিক্স ও বৈশ্বিক সুযোগের সমন্বয়ে গঠিত একটি মানসম্মত শিক্ষামূলক প্ল্যাটফর্ম।',
    'Explore Programs': 'প্রোগ্রাম দেখুন',
    'Meet the Founder': 'প্রতিষ্ঠাতার সাথে পরিচিত হোন',
    'Official Certificate Verification & Download': 'অফিশিয়াল সার্টিফিকেট যাচাই ও ডাউনলোড',
    'Find & Download Your Certificate': 'আপনার সার্টিফিকেট খুঁজুন ও ডাউনলোড করুন',
    'Enter your registered name, email address, phone number, or Certificate ID to retrieve your official certificate.': 'আপনার নিবন্ধিত নাম, ইমেইল, ফোন নম্বর অথবা সার্টিফিকেট আইডি লিখে অফিশিয়াল সার্টিফিকেট সংগ্রহ করুন।',
    'Enter Certificate ID, Name, Email, or Phone': 'সার্টিফিকেট আইডি, নাম, ইমেইল বা ফোন লিখুন',
    'Verify Now': 'যাচাই করুন',

    // Aggregate Impact Strip
    'AGGREGATE IMPACT': 'সামগ্রিক প্রভাব',
    'Zun Synthesis Academy in Numbers': 'সংখ্যায় Zun Synthesis Academy',
    'Aggregate figures only — no personal data': 'শুধুমাত্র সামগ্রিক হিসাব — কোনো ব্যক্তিগত তথ্য নয়',
    'Total Programs': 'মোট প্রোগ্রাম',
    'Total Enrollments': 'মোট এনরোলমেন্ট',
    'Certificates Issued': 'ইস্যুকৃত সার্টিফিকেট',
    'Scholarship / Fee Waiver Recipients': 'বৃত্তি / ফি ওয়েভার প্রাপক',

    // Latest Updates & News
    'From the Academy': 'একাডেমি থেকে',
    'Scroll to explore': 'স্ক্রল করে দেখুন',
    'View Details →': 'বিস্তারিত দেখুন →',
    'No announcements published yet. Check back soon for upcoming seminars and programs.': 'এখনো কোনো ঘোষণা প্রকাশিত হয়নি। আসন্ন সেমিনার ও প্রোগ্রামের জন্য শীঘ্রই আবার দেখুন।',
    'Update': 'আপডেট',

    // Our Core Offerings
    'Master the tools of tomorrow with our specialized workshops and training programs.': 'আমাদের বিশেষায়িত ওয়ার্কশপ ও প্রশিক্ষণ প্রোগ্রামের মাধ্যমে আগামীর দক্ষতা অর্জন করুন।',
    'Biological Sciences': 'জীববিজ্ঞান (Biological Sciences)',
    'Workshops focusing on One Health, epidemiology, nanomedicine, and advanced veterinary sciences.': 'ওয়ান হেলথ, এপিডেমিওলজি, ন্যানোমেডিসিন ও আধুনিক ভেটেরিনারি বিজ্ঞানের ওপর বিশেষ ওয়ার্কশপ।',
    'Bioinformatics & Data': 'বায়োইনফরমেটিক্স ও ডেটা',
    'Merge biology with data science. Master GeoPandas, Matplotlib, and computational biology tools.': 'জীববিজ্ঞানের সাথে ডেটা সায়েন্সের সমন্বয়। GeoPandas, Matplotlib ও কম্পিউটেশনাল বায়োলজি টুল শিখুন।',
    'Programming & Tech': 'প্রোগ্রামিং ও প্রযুক্তি',
    'Learn Python, SQL, and core programming concepts tailored for scientific research and data analysis.': 'বৈজ্ঞানিক গবেষণা ও ডেটা বিশ্লেষণের জন্য উপযোগী Python, SQL ও প্রোগ্রামিংয়ের মূল ধারণা শিখুন।',
    'AI-Powered Research & Vibe Coding': 'AI-চালিত গবেষণা ও ভাইব কোডিং',
    'Master ethical AI integration for academic research, data analytics, prompt engineering, and Vibe Coding to build tech tools without traditional programming.': 'একাডেমিক গবেষণা, ডেটা অ্যানালিটিক্স, প্রম্পট ইঞ্জিনিয়ারিং ও প্রথাগত কোডিং ছাড়াই টুল তৈরির নৈতিক AI ব্যবহার শিখুন।',
    'IELTS Preparation': 'IELTS প্রস্তুতি',
    'Comprehensive guidance and practice sessions to achieve your target band score for studying abroad.': 'বিদেশে উচ্চশিক্ষার লক্ষ্যে কাঙ্ক্ষিত ব্যান্ড স্কোর অর্জনের জন্য সম্পূর্ণ দিকনির্দেশনা ও অনুশীলন সেশন।',
    'Scholarship Guidance': 'বৃত্তি ও উচ্চশিক্ষা গাইডেন্স',
    'End-to-end support for higher education, application strategies, and finding global research opportunities.': 'উচ্চশিক্ষা, আবেদন কৌশল এবং বৈশ্বিক গবেষণার সুযোগ খুঁজে পাওয়ার শুরু থেকে শেষ পর্যন্ত সহায়তা।',
    'Training & Workshops': 'প্রশিক্ষণ ও ওয়ার্কশপ',
    'Join practical workshops that turn research ideas into confident, hands-on skills.': 'বাস্তবভিত্তিক ওয়ার্কশপে যুক্ত হয়ে গবেষণার ধারণাকে আত্মবিশ্বাসী ব্যবহারিক দক্ষতায় রূপান্তর করুন।',
    'Free Seminar': 'ফ্রি সেমিনার',
    'Open live seminars, career talks, and introductory sessions led by researchers and mentors — free for learners.': 'গবেষক ও মেন্টরদের পরিচালিত উন্মুক্ত লাইভ সেমিনার, ক্যারিয়ার টক ও পরিচিতি সেশন — শিক্ষার্থীদের জন্য সম্পূর্ণ ফ্রি।',
    'Custom Training': 'কাস্টম প্রশিক্ষণ',
    'Need specific research methodology or software training?': 'নির্দিষ্ট কোনো গবেষণা পদ্ধতি বা সফটওয়্যার প্রশিক্ষণ প্রয়োজন?',
    'Contact Us': 'যোগাযোগ করুন',
    'Coming Soon': 'শীঘ্রই আসছে',
    'Explore': 'দেখুন',
    'View Programs →': 'প্রোগ্রাম দেখুন →',

    // Active Courses & Seminars Showcase & Checkout
    'Live Catalog': 'লাইভ ক্যাটালগ',
    'Active Courses & Seminars': 'চলমান কোর্স ও সেমিনার',
    'Showing all currently open programs published from our academy registry.': 'আমাদের একাডেমি রেজিস্ট্রি থেকে প্রকাশিত সব চলমান প্রোগ্রাম দেখানো হচ্ছে।',
    'Browse current, coming soon, and previous programs published from our academy registry.': 'আমাদের একাডেমি রেজিস্ট্রি থেকে প্রকাশিত চলমান, আসন্ন ও পূর্ববর্তী প্রোগ্রামগুলো দেখুন।',
    'All Programs': 'সব প্রোগ্রাম',
    'All': 'সব',
    'Current': 'চলমান',
    'Previous': 'পূর্ববর্তী',
    'Completed': 'সম্পন্ন',
    'Loading active programs…': 'চলমান প্রোগ্রাম লোড হচ্ছে…',
    'No live courses published yet.': 'এখনো কোনো লাইভ কোর্স প্রকাশিত হয়নি।',
    'Switch tabs above or check back soon for new cohorts.': 'উপরের ট্যাব পরিবর্তন করুন অথবা নতুন ব্যাচের জন্য শীঘ্রই দেখুন।',
    'FREE': 'ফ্রি',
    'Enroll Now': 'ভর্তি হোন',
    'Register Free': 'ফ্রি রেজিস্ট্রেশন করুন',
    'Read More / Details': 'আরও পড়ুন / বিস্তারিত',
    'Program Details': 'প্রোগ্রামের বিস্তারিত',
    'Enrollment Closes In:': 'ভর্তি শেষ হতে বাকি:',
    'Enrollment Closed': 'ভর্তি বন্ধ হয়েছে',
    'Waiver / Scholarship Closes In:': 'বৃত্তি / ওয়েভার আবেদনের শেষ সময়:',
    'Waiver Closed': 'ওয়েভার বন্ধ',
    'Offer Ends In:': 'অফার শেষ হতে বাকি:',
    'Full Program Details': 'সম্পূর্ণ বিবরণ',
    'Register Directly on Website': 'ওয়েবসাইটে সরাসরি নিবন্ধন করুন',
    'Register via Google Form': 'Google Form দিয়ে নিবন্ধন করুন',
    'Manual MFS / Bank Payment': 'ম্যানুয়াল MFS / ব্যাংক পেমেন্ট',
    'Apply for Scholarship / Fee Waiver': 'বৃত্তি / ফি ওয়েভারের আবেদন করুন',

    // Reviews
    'Learner Voices': 'শিক্ষার্থীদের মতামত',
    'Student Feedback & Ratings': 'শিক্ষার্থীদের মতামত ও রেটিং',
    'Write a Review': 'রিভিউ লিখুন',
    'Write or Edit a Review': 'রিভিউ লিখুন বা বদলান',
    'Your review': 'আপনার রিভিউ',
    'Edit or delete': 'বদলান বা মুছুন',
    'No learner reviews yet.': 'এখনো কোনো রিভিউ নেই।',
    'Completed a ZSA program or workshop? Be the first to rate your experience.': 'ZSA-এর কোনো প্রোগ্রাম বা ওয়ার্কশপ সম্পন্ন করেছেন? প্রথম ব্যক্তি হিসেবে আপনার অভিজ্ঞতা শেয়ার করুন।',
    'Share Your Feedback': 'আপনার মতামত শেয়ার করুন',
    'Give a rating, a comment, or both. Your name appears with it on the homepage.': 'রেটিং দিন, মন্তব্য লিখুন, বা দুটোই দিন। হোমপেজে আপনার নামসহ দেখা যাবে।',
    'What is it about?': 'কোন বিষয়ে মতামত?',
    'The academy as a whole': 'সামগ্রিকভাবে একাডেমি',
    'This is your earlier review. It appears after our team has read it.': 'এটি আপনার আগের মতামত। আমাদের টিম পড়ে নেওয়ার পর প্রকাশ হবে।',
    'This is your earlier review. You can change or delete it here.': 'এটি আপনার আগের মতামত। এখানেই বদলাতে বা মুছতে পারেন।',
    'District': 'জেলা',
    'Upazila': 'উপজেলা',
    'Show the list': 'তালিকা দেখুন',
    'No ratings yet': 'এখনো কেউ রেটিং দেননি',
    'No such name in the list': 'তালিকায় এই নাম নেই',
    'Type or choose': 'লিখুন বা বেছে নিন',
    'District first': 'আগে জেলা দিন',
    'Picture (optional)': 'ছবি (ঐচ্ছিক)',
    'Remove picture': 'ছবি বাদ দিন',
    'Remove Photo': 'ছবি সরান',
    'Your photo, or the first letters of your name, appears beside your reviews and in the community.': 'আপনার ছবি, অথবা ছবি না থাকলে নামের প্রথম অক্ষর, রিভিউয়ের পাশে ও কমিউনিটিতে দেখা যায়।',
    'Photo removed. The first letters of your name are shown instead.': 'ছবি সরানো হয়েছে। এখন নামের প্রথম অক্ষর দেখাবে।',
    'Save changes': 'বদল সেভ করুন',
    'Delete review': 'মুছে ফেলুন',
    'Close the picture': 'ছবি বন্ধ করুন',
    'Written in Bangla': 'বাংলায় লেখা',
    'Written in English': 'ইংরেজিতে লেখা',
    'Bangla in English letters': 'ইংরেজি হরফে বাংলা',
    'See Bangla translation': 'বাংলা অনুবাদ দেখুন',
    'See English translation': 'ইংরেজি অনুবাদ দেখুন',
    'See the original': 'মূল লেখা দেখুন',
    'Translating…': 'অনুবাদ হচ্ছে…',
    'Translated by your browser': 'ব্রাউজারের অনুবাদ',
    'Getting the language, first time only…': 'ভাষাটি নামছে, শুধু প্রথমবার…',
    'Open in Google Translate': 'Google Translate-এ দেখুন',
    'Your changes are saved.': 'বদল সেভ হয়েছে।',
    'Choose your district from the list.': 'তালিকা থেকে আপনার জেলা বেছে নিন।',
    'Choose your district and upazila from the list.': 'তালিকা থেকে জেলা ও উপজেলা বেছে নিন।',
    'Choose your upazila from the list.': 'তালিকা থেকে আপনার উপজেলা বেছে নিন।',
    'This picture cannot be opened. Use a JPG, PNG or WebP.': 'এই ছবিটি খোলা যাচ্ছে না। JPG, PNG বা WebP দিন।',
    'This review and its picture will be deleted for good. Delete them?': 'এই মতামত ও ছবি একেবারে মুছে যাবে। মুছবেন?',
    'Your review has been deleted. You can write a new one whenever you like.': 'আপনার রিভিউ মুছে ফেলা হয়েছে। চাইলে নতুন করে আবার দিতে পারেন।',
    'It was not deleted. Check the internet and try again.': 'মোছা যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।',
    'Your reviews could not be loaded. Check the internet and open this window again.': 'আপনার মতামত আনা যায়নি। ইন্টারনেট দেখে এই জানালাটি আবার খুলুন।',
    'Could not send your feedback. Your text is still here: check the internet and try again.': 'পাঠানো যায়নি। লেখাটি এখানেই আছে, ইন্টারনেট দেখে আবার চেষ্টা করুন।',
    'No more reviews or changes can be sent today. Please come back tomorrow.': 'আজ আর মতামত পাঠানো বা বদলানো যাবে না। কাল আবার আসুন।',
    'No more pictures can be taken today. Send your review without one, or try tomorrow.': 'আজ আর নতুন ছবি নেওয়া যাচ্ছে না। ছবি বাদ দিয়ে পাঠান, অথবা কাল দিন।',
    'This course is no longer open for new reviews.': 'এই কোর্সে এখন নতুন মতামত নেওয়া হচ্ছে না।',
    'Please sign in again to send your review.': 'মতামত পাঠাতে আবার সাইন ইন করুন।',
    'No rating': 'রেটিং দেননি',
    'Pause': 'থামান',
    'Move again': 'আবার চালান',
    'See all reviews': 'সব রিভিউ দেখুন',
    'Show fewer': 'কম দেখুন',
    'See more': 'আরও দেখুন',
    'See less': 'কম দেখুন',
    'Course / Program (optional)': 'কোর্স / প্রোগ্রাম (ঐচ্ছিক)',
    'Your Feedback': 'আপনার মতামত',
    'What helped you, and what should we improve?': 'কী কাজে লেগেছে, আর কী আরও ভালো করা দরকার?',
    'Please choose a rating or write something.': 'একটি রেটিং দিন, অথবা কিছু লিখুন।',
    'Thank you! Your feedback is on the homepage now.': 'ধন্যবাদ! আপনার মতামত এখন হোমপেজে দেখা যাচ্ছে।',
    'Thank you! Our team will read your feedback before it appears.': 'ধন্যবাদ! আমাদের টিম একবার পড়ে নিয়ে আপনার মতামত প্রকাশ করবে।',
    'Rating': 'রেটিং',
    'Course / Program *': 'কোর্স / প্রোগ্রাম *',
    'Role / Institution (optional)': 'পদবি / প্রতিষ্ঠান (ঐচ্ছিক)',
    'Your Feedback *': 'আপনার মতামত *',
    'Submit Feedback': 'মতামত জমা দিন',
    'Submitting…': 'জমা হচ্ছে…',

    // FAQ
    'Need Help?': 'সহায়তা প্রয়োজন?',
    'Frequently Asked Questions': 'সাধারণ জিজ্ঞাসা',
    'How do I verify a ZSA certificate?': 'কীভাবে ZSA সার্টিফিকেট যাচাই করব?',
    'How can I download my certificate as PDF or PNG?': 'আমার সার্টিফিকেট কীভাবে PDF বা PNG হিসেবে ডাউনলোড করব?',
    'Open your verified certificate and use the available PDF or PNG download option. If you are signed in, you can also access certificates from My Certificates in your dashboard.': 'আপনার যাচাইকৃত সার্টিফিকেট খুলে PDF বা PNG ডাউনলোড অপশন ব্যবহার করুন। লগইন করা থাকলে ড্যাশবোর্ডের "আমার সার্টিফিকেট" থেকেও ডাউনলোড করতে পারবেন।',
    'Are scholarships or fee waivers available for programs?': 'প্রোগ্রামগুলোতে কি বৃত্তি বা ফি ওয়েভার পাওয়া যায়?',
    'Availability can vary by program and cohort. Contact the academy before enrolling to ask about current scholarship or fee-waiver options and eligibility.': 'প্রোগ্রাম ও ব্যাচভেদে বৃত্তি বা ফি ওয়েভারের সুবিধা ভিন্ন হতে পারে। ভর্তির আগে বর্তমান সুযোগ ও যোগ্যতা সম্পর্কে জানতে একাডেমির সাথে যোগাযোগ করুন।',
    'Who can join ZSA workshops and courses?': 'কারা ZSA-এর ওয়ার্কশপ ও কোর্সে অংশ নিতে পারবেন?',
    'Students, graduates, researchers, and curious learners are welcome. Check each program description for any recommended background or prerequisites.': 'শিক্ষার্থী, স্নাতক, গবেষক ও আগ্রহী যেকোনো শিক্ষার্থী অংশ নিতে পারবেন। প্রতিটি প্রোগ্রামের বিবরণে প্রয়োজনীয় পূর্বজ্ঞান উল্লেখ থাকে।',
    'How can organizations collaborate with ZSA?': 'কোনো প্রতিষ্ঠান কীভাবে ZSA-এর সাথে যুক্ত হতে পারে?',

    // Partners
    'Network': 'নেটওয়ার্ক',
    'Partners & Collaborators': 'পার্টনার ও সহযোগী প্রতিষ্ঠান',
    'Open for collaborations with student clubs, research groups, and academic organizations.': 'শিক্ষার্থী ক্লাব, গবেষণা দল ও একাডেমিক প্রতিষ্ঠানের সাথে যৌথভাবে কাজ করার জন্য উন্মুক্ত।',
    '0 confirmed partner logos yet — we are actively welcoming academic and research collaborations.': 'এখনো কোনো কনফার্মড পার্টনার লোগো যুক্ত হয়নি — আমরা একাডেমিক ও গবেষণা সহযোগিতার জন্য আগ্রহীদের স্বাগত জানাচ্ছি।',
    'Partner With Us': 'আমাদের সাথে পার্টনার হোন',

    // Contact
    'Have a question about our programs, workshops, certificates, or research collaborations? Send us a message directly using the form and our team will reply to your email.': 'আমাদের প্রোগ্রাম, ওয়ার্কশপ, সার্টিফিকেট বা গবেষণা সহযোগিতা সম্পর্কে কোনো প্রশ্ন থাকলে ফর্মের মাধ্যমে সরাসরি বার্তা পাঠান — আমাদের টিম আপনার ইমেইলে উত্তর দেবে।',
    'Official Academy Inbox': 'অফিশিয়াল একাডেমি ইনবক্স',
    'Message the Academy': 'একাডেমিকে বার্তা পাঠান',
    'Messages go to our official inbox:': 'বার্তাগুলো আমাদের অফিশিয়াল ইনবক্সে যাবে:',
    'Name': 'নাম',
    'Email': 'ইমেইল',
    'Message': 'বার্তা',
    'Your name': 'আপনার নাম',
    'How can we help you?': 'আমরা কীভাবে আপনাকে সাহায্য করতে পারি?',
    'Send Message': 'বার্তা পাঠান',

    // Legal cards & modals
    'Opt-in community profiles, masked certificate verification, account deletion, and zero data selling.': 'ঐচ্ছিক কমিউনিটি প্রোফাইল, সুরক্ষিত সার্টিফিকেট যাচাই, স্থায়ী অ্যাকাউন্ট মুছে ফেলা এবং ডেটা বিক্রি না করার নিশ্চয়তা।',
    'Course access, 90% completion, MFS payment verification, waivers, refunds, and certificate authenticity.': 'কোর্স অ্যাক্সেস, ৯০% সম্পন্ন নীতি, MFS পেমেন্ট যাচাই, ওয়েভার, রিফান্ড ও সার্টিফিকেটের সত্যতা।',
    'Privacy & Security Policy': 'প্রাইভেসি ও নিরাপত্তা নীতি',
    'Zun Synthesis Academy is committed to protecting the privacy and security of our learners.': 'Zun Synthesis Academy শিক্ষার্থীদের তথ্যের গোপনীয়তা ও নিরাপত্তা রক্ষায় প্রতিশ্রুতিবদ্ধ।',
    'Clear rules covering enrollments, recorded courses, payments, waivers, and credentials.': 'ভর্তি, রেকর্ডেড কোর্স, পেমেন্ট, ওয়েভার এবং সার্টিফিকেট সংক্রান্ত স্পষ্ট নিয়মাবলি।',

    // About Founder
    'About The Founder': 'প্রতিষ্ঠাতা সম্পর্কে',
    'Md. Nafizur Rahman': 'মো. নাফিজুর রহমান',
    'DVM Student (Level-4, Sem-2)': 'DVM শিক্ষার্থী (লেভেল-৪, সেমিস্টার-২)',
    'DVM Student (Level-4, Semester-2) · Faculty of Veterinary and Animal Sciences, University of Rajshahi': 'DVM শিক্ষার্থী (লেভেল-৪, সেমিস্টার-২) · ভেটেরিনারি অ্যান্ড অ্যানিমেল সায়েন্সেস অনুষদ, রাজশাহী বিশ্ববিদ্যালয়',
    'Clinical Surveillance & AMR Stewardship': 'ক্লিনিক্যাল সার্ভেইল্যান্স ও AMR তদারকি',
    'Leading an extensive One Health investigation evaluating veterinary prescribing patterns, owner KAP, and self-medication behaviors in companion animals in Rajshahi.': 'রাজশাহীতে পোষা প্রাণীর চিকিৎসায় অ্যান্টিমাইক্রোবিয়াল প্রেসক্রিপশন ধারা, মালিকদের জ্ঞান ও স্ব-চিকিৎসা আচরণ নিয়ে ওয়ান হেলথ গবেষণা পরিচালনা করছেন।',
    'Nanomedicine & Computational Biology': 'ন্যানোমেডিসিন ও কম্পিউটেশনাল বায়োলজি',
    'Registered OSF meta-analysis investigating nanoparticle-based Rabies vaccines (mRNA-LNPs, VLPs, nano-adjuvants) and nanoparticle solutions for heavy metal bioaccumulation.': 'ন্যানোপার্টিকেল-ভিত্তিক জলাতঙ্ক ভ্যাকসিন (mRNA-LNPs, VLPs, nano-adjuvants) ও ভারী ধাতুর জৈবসঞ্চয় রোধে নিবন্ধিত OSF মেটা-অ্যানালাইসিস।',
    'Epidemiology & Parasitology': 'এপিডেমিওলজি ও প্যারাসাইটোলজি',
    'Spearheaded Barind Tract free-roaming dog ectoparasite surveillance (310 dogs, 2,908 parasites), Cimex spp. student hall dynamics, and Capillaria spp. molecular characterization.': 'বরেন্দ্র অঞ্চলে মুক্ত কুকুরের বহিঃপরজীবী জরিপ (৩১০টি কুকুর, ২,৯০৮টি পরজীবী), ছাত্র হলে Cimex spp. এবং Capillaria spp.-এর আণবিক বিশ্লেষণ পরিচালনা করেছেন।',
    'Software & HealthTech Engineering': 'সফটওয়্যার ও হেলথটেক ইঞ্জিনিয়ারিং',
    "Engineered autonomous AI platforms including PoultryMedix, ZunSync, Zun Synthesis Academy (ZSA), and Professor's Vet & Pet Care clinic system.": 'PoultryMedix, ZunSync, Zun Synthesis Academy (ZSA) এবং Professor\'s Vet & Pet Care-এর মতো স্বয়ংক্রিয় AI ও স্বাস্থ্য-প্রযুক্তি প্ল্যাটফর্ম নির্মাণ করেছেন।',
    'Cell / WhatsApp': 'ফোন / WhatsApp',
    'Email (Founder & CEO)': 'ইমেইল (প্রতিষ্ঠাতা ও সিইও)',

    // Auth Modal & Student Dashboard
    'Create an Account': 'অ্যাকাউন্ট তৈরি করুন',
    'Join Zun Synthesis Academy to manage your profile and certificates.': 'আপনার প্রোফাইল ও সার্টিফিকেট পরিচালনা করতে Zun Synthesis Academy-তে যোগ দিন।',
    'Continue with Google': 'Google দিয়ে চালিয়ে যান',
    'or': 'অথবা',
    'Full Name': 'পূর্ণ নাম',
    'Your full name': 'আপনার পূর্ণ নাম',
    'Email Address': 'ইমেইল ঠিকানা',
    'Password': 'পাসওয়ার্ড',
    'At least 8 characters': 'কমপক্ষে ৮ অক্ষর',
    'Forgot password?': 'পাসওয়ার্ড ভুলে গেছেন?',
    'Create Account': 'অ্যাকাউন্ট তৈরি করুন',
    'Already have an account?': 'ইতিমধ্যেই অ্যাকাউন্ট আছে?',
    'Log in': 'লগ ইন করুন',
    'Welcome Back': 'স্বাগতম',
    'Reset Password': 'পাসওয়ার্ড রিসেট করুন',
    'Create an account': 'নতুন অ্যাকাউন্ট তৈরি করুন',
    '6-Digit Verification Code': '৬-অঙ্কের ভেরিফিকেশন কোড',
    'Verify & Continue': 'যাচাই করে এগিয়ে যান',
    'Resend Verification Code': 'ভেরিফিকেশন কোড আবার পাঠান',
    'New Password': 'নতুন পাসওয়ার্ড',
    'Confirm New Password': 'নতুন পাসওয়ার্ড নিশ্চিত করুন',
    'Update Password & Log In': 'পাসওয়ার্ড আপডেট ও লগ ইন করুন',
    'Learner space': 'শিক্ষার্থী প্যানেল',
    'Welcome back': 'স্বাগতম',
    'Save Profile': 'প্রোফাইল সংরক্ষণ করুন',
    'Save Changes': 'পরিবর্তন সংরক্ষণ করুন',
    'Upload Profile Photo': 'প্রোফাইল ছবি আপলোড',
    'Verified Account Email': 'যাচাইকৃত ইমেইল',
    'Institution / Organization': 'প্রতিষ্ঠান / বিশ্ববিদ্যালয়',
    'e.g. University of Rajshahi': 'যেমন: রাজশাহী বিশ্ববিদ্যালয়',
    'Short Bio / Research Interests': 'সংক্ষিপ্ত পরিচিতি / গবেষণার আগ্রহ',
    'e.g. One Health, Bioinformatics & Computational Biology': 'যেমন: ওয়ান হেলথ, বায়োইনফরমেটিক্স ও কম্পিউটেশনাল বায়োলজি',
    'ZSA Community & Professional Links': 'ZSA কমিউনিটি ও প্রফেশনাল লিংক',
    'You are in full control: only the links and email you explicitly enable will appear in ZSA Community. Phone numbers and private account data are never shown publicly.': 'সম্পূর্ণ নিয়ন্ত্রণ আপনার হাতে: আপনি যে লিংক ও ইমেইল চালু করবেন শুধুমাত্র সেগুলোই ZSA কমিউনিটিতে দেখাবে। ফোন নম্বর ও ব্যক্তিগত তথ্য কখনোই প্রকাশ্যে দেখানো হয় না।',
    'View Community →': 'কমিউনিটি দেখুন →',
    'Publish my profile in ZSA Community': 'আমার প্রোফাইল ZSA কমিউনিটিতে প্রকাশ করুন',
    'Off by default. Turn on when you want peers and researchers to find you.': 'ডিফল্টভাবে বন্ধ থাকে। সহপাঠী ও গবেষকদের সাথে যুক্ত হতে চাইলে চালু করুন।',
    'Public Contact Email (optional)': 'পাবলিক যোগাযোগ ইমেইল (ঐচ্ছিক)',
    'Leave blank to use verified email if enabled': 'খালি রাখলে ভেরিফায়েড ইমেইল ব্যবহৃত হবে',
    'Show my email publicly in ZSA Community': 'ZSA কমিউনিটিতে আমার ইমেইল প্রকাশ্যে দেখান',
    'ResearchGate URL': 'ResearchGate লিংক',
    'Google Scholar URL': 'Google Scholar লিংক',
    'LinkedIn URL': 'LinkedIn লিংক',
    'GitHub URL': 'GitHub লিংক',
    'Portfolio / Website URL': 'পোর্টফোলিও / ওয়েবসাইট লিংক',
    'Custom / Extra Links (ORCID, X, YouTube, Kaggle, etc.)': 'অতিরিক্ত / কাস্টম লিংক (ORCID, X, YouTube, Kaggle ইত্যাদি)',
    'Add Custom Link': 'কাস্টম লিংক যোগ করুন',
    'Receive new program & workshop launch emails': 'নতুন প্রোগ্রাম ও ওয়ার্কশপের ইমেইল নোটিফিকেশন পান',
    'Get notified when Zun Synthesis Academy opens new free workshops, courses, or scholarship cohorts.': 'নতুন ফ্রি ওয়ার্কশপ, কোর্স বা স্কলারশিপ ব্যাচ চালু হলে ইমেইলে জানুন।',
    'Delete Account Permanently': 'অ্যাকাউন্ট স্থায়ীভাবে মুছুন',
    'Delete Account Permanently?': 'অ্যাকাউন্ট স্থায়ীভাবে মুছে ফেলবেন?',

    // Checkout Modal (zsa-checkout.js)
    'Payment Reference Code': 'পেমেন্ট রেফারেন্স কোড',
    'Payment Method *': 'পেমেন্ট মাধ্যম *',
    'Sender Number / Account *': 'প্রেরকের নম্বর / অ্যাকাউন্ট *',
    'Transaction ID (TrxID) *': 'ট্রানজেকশন আইডি (TrxID) *',
    'Reference / Note (optional)': 'রেফারেন্স / নোট (ঐচ্ছিক)',
    'Submit Payment for Verification': 'যাচাইয়ের জন্য পেমেন্ট জমা দিন',
    'Full Waiver': 'সম্পূর্ণ ওয়েভার (Full Waiver)',
    'Partial Waiver': 'আংশিক ওয়েভার (Partial Waiver)',
    'Supporting Document URL (optional)': 'সহায়ক ডকুমেন্ট লিংক (ঐচ্ছিক)',
    'Submit Waiver Application': 'ওয়েভার আবেদন জমা দিন',
    'Phone (optional)': 'ফোন নম্বর (ঐচ্ছিক)',

    // Community Member Modal
    'View Profile →': 'প্রোফাইল দেখুন →',
    'Verified Member': 'যাচাইকৃত সদস্য',
    'ZSA Programs': 'ZSA প্রোগ্রামসমূহ',
    'Connect': 'যুক্ত হোন',
    'Copy Profile Link': 'প্রোফাইল লিংক কপি করুন',

    // Verify Portal (verify.html)
    'Certificates Portal': 'সার্টিফিকেট পোর্টাল',
    'Enter your registered name, email address, phone number, or Certificate ID below to retrieve your official certificate.': 'আপনার নিবন্ধিত নাম, ইমেইল, ফোন নম্বর অথবা সার্টিফিকেট আইডি লিখে অফিশিয়াল সার্টিফিকেট সংগ্রহ করুন।',
    'Search by name, email, phone, or Certificate ID…': 'নাম, ইমেইল, ফোন বা সার্টিফিকেট আইডি দিয়ে খুঁজুন…',
    'Search': 'খুঁজুন',
    'No Certificate Selected': 'কোনো সার্টিফিকেট নির্বাচিত হয়নি',
    'Use the search box above to find your certificate.': 'আপনার সার্টিফিকেট খুঁজতে উপরের সার্চ বক্স ব্যবহার করুন।',
    'Matching records': 'মিলে যাওয়া রেকর্ডসমূহ',
    'Select a certificate': 'একটি সার্টিফিকেট নির্বাচন করুন',
    'Choose a record below to view details or download your certificate.': 'বিস্তারিত দেখতে বা সার্টিফিকেট ডাউনলোড করতে নিচের একটি রেকর্ড নির্বাচন করুন।',
    'Verifying certificate…': 'সার্টিফিকেট যাচাই করা হচ্ছে…',
    'Looking up the credential record.': 'ক্রেডেনশিয়াল রেকর্ড খোঁজা হচ্ছে।',
    'Certificate not found': 'সার্টিফিকেট পাওয়া যায়নি',
    'No certificate found': 'কোনো সার্টিফিকেট পাওয়া যায়নি',
    'Clear & search again': 'মুছে আবার খুঁজুন',
    'Verified Recipient': 'যাচাইকৃত প্রাপক',
    '← Back to Results': '← ফলাফলে ফিরুন',
    'Course / Program Name': 'কোর্স / প্রোগ্রামের নাম',
    'Issue Date': 'ইস্যুর তারিখ',
    'Certificate ID (C.ID)': 'সার্টিফিকেট আইডি (C.ID)',
    'See Verified Certificate': 'যাচাইকৃত সার্টিফিকেট দেখুন',
    'Copy Verification Link': 'যাচাই লিংক কপি করুন',
    'Add to LinkedIn': 'LinkedIn-এ যোগ করুন',
    '← Back to Details': '← বিবরণে ফিরুন',
    'Verified by Zun Synthesis Academy': 'Zun Synthesis Academy কর্তৃক যাচাইকৃত',
    'Download PDF': 'PDF ডাউনলোড',
    'Download PNG': 'PNG ডাউনলোড',
    'Print': 'প্রিন্ট',
    'Share:': 'শেয়ার:',
    'Link copied!': 'লিংক কপি হয়েছে!',
    'Only public certificate metadata is shown here. Downloads are generated in your browser — nothing is uploaded.': 'এখানে শুধুমাত্র পাবলিক সার্টিফিকেট তথ্য দেখানো হয়। ডাউনলোড সরাসরি আপনার ব্রাউজারে তৈরি হয় — কোথাও আপলোড হয় না।',
    'Verified via Supabase': 'Supabase-এর মাধ্যমে যাচাইকৃত',

    // Community (community.html)
    'Network & Scholars': 'নেটওয়ার্ক ও গবেষকবৃন্দ',
    'ZSA Community': 'ZSA কমিউনিটি',
    'Connect with learners, researchers, and alumni who opted in to share their academic profiles. Only explicitly enabled links and emails are shown.': 'যেসব শিক্ষার্থী, গবেষক ও অ্যালামনাই তাদের একাডেমিক প্রোফাইল শেয়ার করতে সম্মতি দিয়েছেন তাদের সাথে যুক্ত হোন। শুধুমাত্র অনুমোদিত লিংক ও ইমেইল দেখানো হয়।',
    'Manage My Community Profile': 'আমার কমিউনিটি প্রোফাইল পরিচালনা',
    'Search by name, institution, or research interest...': 'নাম, প্রতিষ্ঠান বা গবেষণার আগ্রহ দিয়ে খুঁজুন...',
    'Loading community directory…': 'কমিউনিটি তালিকা লোড হচ্ছে…',
    'No public community profiles yet.': 'এখনো কোনো পাবলিক কমিউনিটি প্রোফাইল নেই।',

    // Category (category.html)
    'Program Category': 'প্রোগ্রাম ক্যাটাগরি',
    'Browse current, upcoming, and previous programs in this category.': 'এই ক্যাটাগরির চলমান, আসন্ন ও পূর্ববর্তী প্রোগ্রামগুলো দেখুন।',
    'Loading programs…': 'প্রোগ্রাম লোড হচ্ছে…',
    'No programs in this tab yet.': 'এই ট্যাবে এখনো কোনো প্রোগ্রাম নেই।',

    // Statistics (statistics.html)
    'Academy overview': 'একাডেমি সারসংক্ষেপ',
    'Aggregate statistics': 'সামগ্রিক পরিসংখ্যান',
    'Counts by program': 'প্রোগ্রাম অনুযায়ী হিসাব',
    'Program': 'প্রোগ্রাম',
    'Enrollments': 'এনরোলমেন্ট',
    'Loading…': 'লোড হচ্ছে…',
    'No programs yet.': 'এখনো কোনো প্রোগ্রাম নেই।',
    'Statistics could not be loaded.': 'পরিসংখ্যান লোড করা যায়নি।',

    // Privacy & Terms standalone headings & sections
    'Legal & Trust': 'আইনি তথ্য ও বিশ্বাসযোগ্যতা',
    'Last updated: December 21, 2026': 'সর্বশেষ আপডেট: ২১ ডিসেম্বর, ২০২৬',
    '1. Information We Collect': '১. আমরা যে তথ্য সংগ্রহ করি',
    '2. How We Use Your Information': '২. আপনার তথ্য কীভাবে ব্যবহার করা হয়',
    '3. Recorded Courses & YouTube Embeds': '৩. রেকর্ডেড কোর্স ও YouTube এমবেড',
    '4. Payments & Transaction Verification': '৪. পেমেন্ট ও লেনদেন যাচাইকরণ',
    '5. Public Certificate Verification & Privacy Masking': '৫. পাবলিক সার্টিফিকেট যাচাই ও গোপনীয়তা রক্ষা',
    '6. Email Preferences & Unsubscribe': '৬. ইমেইল পছন্দ ও আনসাবস্ক্রাইব',
    '7. Data Security, Attendance & Access Controls': '৭. তথ্য নিরাপত্তা, উপস্থিতি ও অ্যাক্সেস নিয়ন্ত্রণ',
    '8. Your Rights & Contact': '৮. আপনার অধিকার ও যোগাযোগ',
    '1. Program Enrollments & Accounts': '১. প্রোগ্রামে ভর্তি ও অ্যাকাউন্ট',
    '2. Manual MFS / Bank Payments & Transfer Charges': '২. ম্যানুয়াল MFS / ব্যাংক পেমেন্ট ও ট্রান্সফার চার্জ',
    '3. Recorded Courses, Access Windows & Content Use': '৩. রেকর্ডেড কোর্স, অ্যাক্সেস সময়সীমা ও কনটেন্ট ব্যবহার',
    '4. Scholarship & Fee Waiver Applications': '৪. বৃত্তি ও ফি ওয়েভার আবেদন',
    '5. Attendance, Certificate Eligibility & Authenticity': '৫. উপস্থিতি, সার্টিফিকেটের যোগ্যতা ও সত্যতা',
    '6. Academy Communications': '৬. একাডেমির যোগাযোগ',
    '7. Contact & Updates': '৭. যোগাযোগ ও আপডেট',

    // Semantic exact matches for main sections in Privacy/Terms
    'When you create an account or use Zun Synthesis Academy (ZSA), we collect only the information needed to deliver educational programs and verifiable credentials:': 'আপনি যখন Zun Synthesis Academy (ZSA)-তে অ্যাকাউন্ট তৈরি করেন বা ব্যবহার করেন, তখন শিক্ষামূলক প্রোগ্রাম ও যাচাইযোগ্য সার্টিফিকেট প্রদানের জন্য প্রয়োজনীয় ন্যূনতম তথ্যই সংগ্রহ করা হয়:',
    'We use your information strictly to authenticate your account, manage enrollments and scholarship waiver applications, resume your recorded lessons, track completion and certificate eligibility, link issued certificates to your Dashboard automatically, respond to contact inquiries, and send essential transactional emails.': 'আপনার তথ্য শুধুমাত্র অ্যাকাউন্ট যাচাই, ভর্তি ও বৃত্তি আবেদন পরিচালনা, রেকর্ডেড ক্লাস প্লেব্যাক রিজিউম, কোর্স সম্পন্ন ও সার্টিফিকেটের যোগ্যতা নির্ধারণ, ড্যাশবোর্ডে সার্টিফিকেট স্বয়ংক্রিয়ভাবে যুক্ত করা, আপনার প্রশ্নের উত্তর দেওয়া এবং জরুরি ইমেইল পাঠানোর জন্য ব্যবহৃত হয়।',
    'Never sell or rent your personal information.': 'আপনার ব্যক্তিগত তথ্য কখনো বিক্রি বা ভাড়া দেওয়া হয় না।',

    // Home page: hero, news and the PraniMedix partnership
    'Education, research and skills': 'শিক্ষা, গবেষণা ও দক্ষতা',
    'Live seminars and courses in animal science, research methods, data analysis and AI.': 'প্রাণিবিজ্ঞান, গবেষণা পদ্ধতি, ডেটা অ্যানালাইসিস ও AI নিয়ে লাইভ সেমিনার ও কোর্স।',
    'FREE SEMINAR': 'ফ্রি সেমিনার',
    'Free Seminars': 'ফ্রি সেমিনার',
    'Advancing Poultry Health': 'পোল্ট্রি স্বাস্থ্য ও আধুনিক খামার ব্যবস্থাপনা',
    'Field Challenges, Antibiotic-Free Brooding and Entrepreneurship': 'মাঠপর্যায়ের চ্যালেঞ্জ, অ্যান্টিবায়োটিক-মুক্ত ব্রুডিং ও উদ্যোক্তা বিষয়ক আলোচনা ও পরামর্শ',
    'PraniMedix and Zun Synthesis Academy (ZSA), powered by PoultryMedix, are hosting a free live online seminar bringing practical field insights together for veterinary students, poultry farmers, and emerging agri-entrepreneurs.': 'পোল্ট্রি খামারের রোগ নির্ণয়, অ্যান্টিবায়োটিক-মুক্ত ব্রুডিং এবং লাভজনক খামার উদ্যোক্তা হয়ে ওঠার বাস্তব গাইডলাইন নিয়ে বিশেষ ফ্রি লাইভ অনলাইন সেমিনার। PraniMedix ও Zun Synthesis Academy (ZSA)-এর যৌথ উদ্যোগে এবং PoultryMedix অ্যাপের সৌজন্যে আয়োজিত হচ্ছে এই প্র্যাকটিক্যাল সেশন।',
    'Google Meet · Live Online': 'Google Meet · লাইভ অনলাইন',
    '7:00 – 8:30 PM BST': 'সন্ধ্যা ৭:০০ – ৮:৩০ (BST)',
    '8 January 2027': '৮ জানুয়ারি ২০২৭',
    'Standard Participation E-Certificate (Non-Verified)': 'Standard E-Certificate (Non-Verified)',
    'Up to a 50%–70% waiver on upcoming paid workshops and courses': 'আসন্ন পেইড ওয়ার্কশপ ও কোর্সে Up to 50%–70% Waiver',
    'Date to be announced': 'তারিখ শিগগিরই জানানো হবে',
    'Details and registration': 'বিস্তারিত ও নিবন্ধন',
    'From the academy': 'একাডেমি থেকে',
    'About the partnership': 'সহযোগিতা সম্পর্কে',
    'Loading updates': 'আপডেট আনা হচ্ছে',
    'Our collaboration': 'আমাদের সহযোগিতা',
    'Animal health apps for farmers and vets in Bangladesh': 'বাংলাদেশের খামারি ও ভেটদের জন্য প্রাণিস্বাস্থ্যের অ্যাপ',
    'PraniMedix builds the apps, and Zun Synthesis Academy teaches: seminars, courses and registration happen here. The first joint program is a free live online seminar on poultry health, powered by PoultryMedix.': 'PraniMedix অ্যাপ বানায়, আর Zun Synthesis Academy শেখায়: সেমিনার, কোর্স ও নিবন্ধন সব এখানে। প্রথম যৌথ আয়োজন পোল্ট্রি স্বাস্থ্য নিয়ে একটি ফ্রি লাইভ অনলাইন সেমিনার, PoultryMedix অ্যাপের সৌজন্যে।',
    'About our collaboration': 'আমাদের সহযোগিতা সম্পর্কে জানুন',
    'Visit pranimedix.app': 'pranimedix.app দেখুন',
    'Payment is verified before enrollment': 'পেমেন্ট যাচাইয়ের পর ভর্তি',
    'Paid programs are enrolled through the program checkout': 'পেইড প্রোগ্রামে ভর্তি হতে প্রোগ্রামের পেমেন্ট পেজ ব্যবহার করুন',
    'collaborator': 'সহযোগী',
    'Too many attempts. Please try again later.': 'অনেকবার চেষ্টা হয়েছে। একটু পরে আবার চেষ্টা করুন।',

    // Dialogs, dashboard and program cards
    'Check': '৬ সংখ্যার যাচাই কোড পেতে',
    'your email': 'আপনার',
    'for the 6-digit verification code.': 'ইমেইলটি দেখুন।',
    'Learner Dashboard': 'শিক্ষার্থীর ড্যাশবোর্ড',
    'Program details': 'প্রোগ্রামের বিস্তারিত',
    'Courses': 'কোর্স',
    'Upcoming Courses': 'আসন্ন কোর্স',
    'Current Courses': 'চলমান কোর্স',
    'Previous/Closed Courses': 'আগের বা বন্ধ কোর্স',
    'All courses': 'সব কোর্স',
    'Course fee': 'কোর্স ফি',
    'Instructor': 'প্রশিক্ষক',
    'Schedule': 'সময়সূচি',
    'Syllabus': 'পাঠ্যসূচি',
    'Apply for Financial Aid': 'আর্থিক সহায়তার আবেদন',
    'Financial Aid / Fee Waiver Application': 'আর্থিক সহায়তা বা ফি মওকুফের আবেদন',
    'Requested discount amount': 'কত টাকা ছাড় চান',
    'Why are you applying?': 'কেন আবেদন করছেন?',
    'Submit application': 'আবেদন জমা দিন',
    'Share the circumstances that would help us review your application.': 'আপনার পরিস্থিতি লিখুন, যাতে আবেদনটি বিবেচনা করতে সুবিধা হয়।',
    'Direct enrollment': 'সরাসরি ভর্তি',
    'Syllabus details will be announced.': 'পাঠ্যসূচি পরে জানানো হবে।',
    'Create a learner account or log in to enroll.': 'ভর্তি হতে অ্যাকাউন্ট খুলুন বা লগ ইন করুন।',
    'Enrollment confirmed. Welcome to the course!': 'ভর্তি নিশ্চিত হয়েছে। কোর্সে স্বাগতম।',
    'Data Collection & Opt-In Community': 'কী তথ্য নিই, কমিউনিটিতে কী দেখা যায়',
    'We collect only account, enrollment, and contact details you provide. Your phone number and private account data are never shown publicly. Inside ZSA Community, only the profile links and email you explicitly enable are displayed.': 'আপনি যে অ্যাকাউন্ট, ভর্তি ও যোগাযোগের তথ্য দেন, শুধু তা-ই নিই। আপনার ফোন নম্বর ও ব্যক্তিগত তথ্য কখনো প্রকাশ্যে দেখানো হয় না। ZSA কমিউনিটিতে শুধু আপনার চালু করা প্রোফাইল লিংক ও ইমেইল দেখা যায়।',
    'Certificate Privacy Masking': 'সার্টিফিকেটে গোপনীয়তা',
    'Public certificate searches mask email addresses and phone numbers (e.g.': 'সবার জন্য খোলা সার্টিফিকেট খোঁজায় ইমেইল ও ফোন নম্বর ঢাকা থাকে (যেমন',
    ') so anonymous visitors cannot scrape personal contact details.': '), তাই অচেনা কেউ যোগাযোগের তথ্য সংগ্রহ করতে পারে না।',
    'Data Security & Account Deletion': 'তথ্যের নিরাপত্তা ও অ্যাকাউন্ট মোছা',
    'Records are protected by Supabase Postgres Row Level Security (RLS). You may permanently delete your account, profile, course progress, and community listing anytime from': 'তথ্য Supabase Postgres-এর Row Level Security (RLS) দিয়ে সুরক্ষিত। অ্যাকাউন্ট, প্রোফাইল, কোর্সের অগ্রগতি ও কমিউনিটির তালিকা যেকোনো সময় স্থায়ীভাবে মুছতে পারেন এখান থেকে:',
    'My Dashboard → Profile': 'আমার ড্যাশবোর্ড → প্রোফাইল',
    '. We never sell or rent your personal data.': '। আপনার ব্যক্তিগত তথ্য আমরা কখনো বিক্রি বা ভাড়া দিই না।',
    'Third-Party Services & Storage': 'অন্য প্রতিষ্ঠানের সেবা ও ব্রাউজারে রাখা তথ্য',
    'We use Supabase (Auth & Storage), Google OAuth (optional), and privacy-enhanced YouTube embeds (': 'আমরা Supabase (লগইন ও স্টোরেজ), Google লগইন (ঐচ্ছিক) এবং গোপনীয়তা রক্ষাকারী YouTube ভিডিও ব্যবহার করি (',
    '). Browser': ')। ব্রাউজারের',
    'stores theme preference and playback resume backup.': 'শুধু থিম, ভাষা ও ভিডিও কোথায় থেমেছিল তা মনে রাখে।',
    'Updated December 2026. View full page:': 'হালনাগাদ ডিসেম্বর ২০২৬। পুরো পাতা দেখুন:',
    '1. Enrollments & Manual Payments': '১. ভর্তি ও পেমেন্ট',
    'Free programs confirm instantly; paid programs require verified MFS/Bank payment (including any applicable Send Money/transfer charge) or an approved scholarship waiver. Each': 'ফ্রি প্রোগ্রামে সঙ্গে সঙ্গে ভর্তি নিশ্চিত হয়। পেইড প্রোগ্রামে যাচাই করা MFS বা ব্যাংক পেমেন্ট (সেন্ড মানি বা ট্রান্সফার চার্জসহ) অথবা অনুমোদিত ফি মওকুফ লাগে। প্রতিটি',
    'may only be used once.': 'একবারই ব্যবহার করা যায়।',
    '2. Recorded Courses & Access Windows': '২. রেকর্ড করা কোর্স ও দেখার মেয়াদ',
    'Unlisted YouTube lessons are strictly for the enrolled learner’s personal study. Each lesson requires 90% unique watch time (fast-forwarding does not count). Programs may have Lifetime or fixed-day access; issued certificates stay verifiable after access expires.': 'রেকর্ড করা ক্লাস শুধু ভর্তি হওয়া শিক্ষার্থীর নিজের পড়ার জন্য। প্রতিটি ক্লাসের ৯০% দেখতে হয়, টেনে দেখলে গোনা হয় না। প্রোগ্রাম আজীবন বা নির্দিষ্ট দিনের জন্য খোলা থাকে। মেয়াদ শেষ হলেও সার্টিফিকেট যাচাই করা যায়।',
    '3. Refunds & Waivers': '৩. ফেরত ও ফি মওকুফ',
    'Manual fee payments are verified before enrollment activation. Contact': 'ভর্তি চালুর আগে পেমেন্ট যাচাই করা হয়। যোগাযোগ করুন',
    'for payment discrepancies or refund reviews prior to course access. Waiver seats are reviewed on financial need and merit.': 'ঠিকানায়, যদি পেমেন্টে গরমিল হয় বা কোর্স শুরুর আগে টাকা ফেরত চান। ফি মওকুফ দেওয়া হয় আর্থিক প্রয়োজন ও মেধা দেখে।',
    '4. Certificate Authenticity & Community Conduct': '৪. সার্টিফিকেটের সত্যতা ও কমিউনিটির আচরণ',
    'Certificates must not be altered or forged; ZSA may revoke credentials obtained fraudulently. Public community profiles must contain accurate, respectful academic information.': 'সার্টিফিকেট বদলানো বা জাল করা যাবে না। প্রতারণা করে নেওয়া সার্টিফিকেট ZSA বাতিল করতে পারে। কমিউনিটির প্রোফাইলে সঠিক ও শালীন তথ্য দিতে হবে।',
    'Certificate ID, Name, Email, or Phone': 'সার্টিফিকেট আইডি, নাম, ইমেইল বা ফোন',
    'Re-enter new password': 'নতুন পাসওয়ার্ড আবার লিখুন',
    'Advancing Poultry Health: Field Challenges, Antibiotic-Free Brooding and Entrepreneurship': 'পোল্ট্রি স্বাস্থ্য ও আধুনিক খামার ব্যবস্থাপনা: মাঠপর্যায়ের চ্যালেঞ্জ, অ্যান্টিবায়োটিক-মুক্ত ব্রুডিং ও উদ্যোক্তা বিষয়ক আলোচনা ও পরামর্শ',
    'Details →': 'বিস্তারিত →',
    'Free': 'ফ্রি'
  };

  // Pattern translations for dynamic numeric / parameterized labels
  var MONTHS_BN = { jan: 'জানুয়ারি', feb: 'ফেব্রুয়ারি', mar: 'মার্চ', apr: 'এপ্রিল', may: 'মে', jun: 'জুন', jul: 'জুলাই', aug: 'আগস্ট', sep: 'সেপ্টেম্বর', oct: 'অক্টোবর', nov: 'নভেম্বর', dec: 'ডিসেম্বর' };
  var PATTERNS_BN = [
    [/^(\d{1,2} )?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{4})$/, function (_, d, m, y) { return bnDigits(d || '') + MONTHS_BN[m.toLowerCase()] + ' ' + bnDigits(y); }],
    [/^All \((\d+)\)$/i, function (_, n) { return 'সব (' + bnDigits(n) + ')'; }],
    [/^Current \((\d+)\)$/i, function (_, n) { return 'চলমান (' + bnDigits(n) + ')'; }],
    [/^Coming Soon \((\d+)\)$/i, function (_, n) { return 'শীঘ্রই আসছে (' + bnDigits(n) + ')'; }],
    [/^([\d,]+) registered$/, function (_, n) { return 'নিবন্ধন ' + bnDigits(n); }],
    [/^([\d,]+) attended$/, function (_, n) { return 'উপস্থিত ' + bnDigits(n); }],
    [/^([\d,]+) certificates$/, function (_, n) { return 'সার্টিফিকেট ' + bnDigits(n); }],
    [/^Previous \((\d+)\)$/i, function (_, n) { return 'পূর্ববর্তী (' + bnDigits(n) + ')'; }],
    [/^(\d+)\s+Seminar Available$/i, function (_, n) { return bnDigits(n) + 'টি সেমিনার চালু আছে'; }],
    [/^(\d+)\s+Seminars$/i, function (_, n) { return bnDigits(n) + 'টি সেমিনার চালু আছে'; }],
    [/^(\d+)\s+Course Available$/i, function (_, n) { return bnDigits(n) + 'টি কোর্স চালু আছে'; }],
    [/^(\d+)\s+Programs Available$/i, function (_, n) { return bnDigits(n) + 'টি প্রোগ্রাম চালু আছে'; }],
    [/^(\d+)\s+Reviews?$/i, function (_, n) { return bnDigits(n) + 'টি রিভিউ'; }],
    [/^([\d.]+) \/ 5$/, function (_, r) { return bnDigits(r) + ' / ৫'; }],
    [/^Average of (\d+) ratings?$/, function (_, n) { return bnDigits(n) + 'টি রেটিংয়ের গড়'; }],
    [/^(\d+)\s+members?$/i, function (_, n) { return bnDigits(n) + ' জন সদস্য'; }],
    [/^Welcome back,\s*(.+)$/i, function (_, name) { return 'স্বাগতম, ' + name; }],
    [/^Sending as\s+(.+)$/i, function (_, who) { return who + ' হিসেবে পাঠানো হচ্ছে'; }],
    [/^(.+?)\s+—\s+Ends In:$/i, function (_, label) { return label + ' — শেষ হতে বাকি:'; }],
    [/^Searching for\s+(.+?)…$/i, function (_, q) { return q + ' খোঁজা হচ্ছে…'; }],
    [/^← Back to\s+(.+)$/i, function (_, cat) { return '← ' + cat + '-এ ফিরুন'; }],
    [/^(\d+)\s+published programs? in\s+(.+)\.$/i, function (_, n, cat) { return cat + '-এ ' + bnDigits(n) + 'টি প্রকাশিত প্রোগ্রাম রয়েছে।'; }],
    [/^(\d+)\s+matching certificates? found for\s+"(.+?)"\..*$/i, function (_, n, q) { return '"' + q + '"-এর জন্য ' + bnDigits(n) + 'টি সার্টিফিকেট পাওয়া গেছে। বিস্তারিত দেখতে একটি নির্বাচন করুন।'; }]
  ];

  function normKey(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  function translateText(raw) {
    var trimmed = normKey(raw);
    if (!trimmed) return null;
    if (Object.prototype.hasOwnProperty.call(EXACT_BN, trimmed)) {
      return EXACT_BN[trimmed];
    }
    for (var i = 0; i < PATTERNS_BN.length; i++) {
      var m = trimmed.match(PATTERNS_BN[i][0]);
      if (m) return PATTERNS_BN[i][1].apply(null, m);
    }
    return null;
  }

  function shouldSkipElement(el) {
    if (!el) return true;
    var cur = el.nodeType === 3 ? el.parentElement : el;
    while (cur && cur.nodeType === 1) {
      if (SKIP_TAGS[cur.tagName]) return true;
      if (cur.id === 'certSheet' || cur.hasAttribute('data-no-i18n')) return true;
      if (cur.isContentEditable) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  var currentLang = 'en';
  try {
    currentLang = localStorage.getItem(STORAGE_KEY) === 'bn' ? 'bn' : 'en';
  } catch (_) {}

  var isApplying = false;

  function applyHtmlOverrides(root, targetLang) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-zsa-html-bn]').forEach(function (el) {
      if (!el.hasAttribute('data-zsa-html-en')) {
        el.setAttribute('data-zsa-html-en', el.innerHTML);
      }
      var nextHtml = targetLang === 'bn' ? el.getAttribute('data-zsa-html-bn') : el.getAttribute('data-zsa-html-en');
      if (nextHtml != null && el.innerHTML !== nextHtml) {
        el.innerHTML = nextHtml;
      }
    });
  }

  function applyAttributes(root, targetLang) {
    if (!root || !root.querySelectorAll) return;
    var ATTRS = ['placeholder', 'title'];
    root.querySelectorAll('input, textarea, button, a, [title]').forEach(function (el) {
      if (el.closest('#certSheet') || el.hasAttribute('data-no-i18n')) return;
      ATTRS.forEach(function (attr) {
        var val = el.getAttribute(attr);
        if (!val) return;
        var storeKey = 'zsaEn_' + attr;
        if (targetLang === 'bn') {
          if (!el.dataset[storeKey]) {
            el.dataset[storeKey] = val;
          } else {
            var curBn = translateText(el.dataset[storeKey]);
            if (val !== curBn && translateText(val) !== null) {
              el.dataset[storeKey] = val;
            }
          }
          var bn = translateText(el.dataset[storeKey]);
          if (bn !== null && val !== bn) el.setAttribute(attr, bn);
        } else if (el.dataset[storeKey] && val !== el.dataset[storeKey]) {
          el.setAttribute(attr, el.dataset[storeKey]);
        }
      });
    });
  }

  function applyTextNodes(root, targetLang) {
    if (!root) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return shouldSkipElement(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);

    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var curVal = node.nodeValue;
      var trimmedCur = normKey(curVal);
      var lead = curVal.match(/^\s*/)[0];
      var trail = curVal.match(/\s*$/)[0];

      if (targetLang === 'bn') {
        if (node._zsaEn === undefined) {
          node._zsaEn = curVal;
        } else if (normKey(curVal) !== normKey(node._zsaBn || '') && translateText(trimmedCur) !== null) {
          node._zsaEn = curVal;
        }
        var enTrim = normKey(node._zsaEn);
        var translated = translateText(enTrim);
        if (translated !== null) {
          var nextVal = (node._zsaEn.match(/^\s*/)[0] || lead) + translated + (node._zsaEn.match(/\s*$/)[0] || trail);
          node._zsaBn = nextVal;
          if (node.nodeValue !== nextVal) node.nodeValue = nextVal;
        }
      } else if (node._zsaEn !== undefined && node.nodeValue !== node._zsaEn) {
        if (node._zsaBn && node.nodeValue === node._zsaBn) {
          node.nodeValue = node._zsaEn;
        }
      }
    }
  }

  function updateToggleButtons() {
    var nextLabel = currentLang === 'bn' ? 'EN' : 'বাংলা';
    var aria = currentLang === 'bn' ? 'Switch website language to English' : 'ওয়েবসাইটের ভাষা বাংলায় পরিবর্তন করুন';
    document.querySelectorAll('#langToggle, [data-zsa-lang-toggle]').forEach(function (btn) {
      btn.textContent = nextLabel;
      btn.setAttribute('aria-label', aria);
      btn.title = currentLang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন';
    });
  }

  function ensureBanglaFont() {
    if (document.getElementById('zsaBanglaFontLink')) return;
    var link = document.createElement('link');
    link.id = 'zsaBanglaFontLink';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
    var style = document.createElement('style');
    style.id = 'zsaBanglaFontStyle';
    style.textContent = 'html[lang="bn"] body{font-family:"Hind Siliguri",Inter,system-ui,sans-serif}';
    document.head.appendChild(style);
  }

  function apply(root) {
    if (isApplying) return;
    isApplying = true;
    try {
      ensureBanglaFont();
      document.documentElement.lang = currentLang;
      var target = root || document.body;
      if (target) {
        applyHtmlOverrides(target, currentLang);
        applyAttributes(target, currentLang);
        applyTextNodes(target, currentLang);
      }
      updateToggleButtons();
    } finally {
      isApplying = false;
    }
    if (typeof global.ZSA_LAYOUT_NAV === 'function') {
      global.requestAnimationFrame(function () { global.ZSA_LAYOUT_NAV(); });
    }
  }

  function setLang(lang) {
    currentLang = lang === 'bn' ? 'bn' : 'en';
    try { localStorage.setItem(STORAGE_KEY, currentLang); } catch (_) {}
    apply(document.body);
    try {
      global.dispatchEvent(new CustomEvent('zsa-lang-change', { detail: { lang: currentLang } }));
    } catch (_) {}
  }

  function toggle() {
    setLang(currentLang === 'bn' ? 'en' : 'bn');
  }

  function wire() {
    document.querySelectorAll('#langToggle, [data-zsa-lang-toggle]').forEach(function (btn) {
      if (btn.dataset.zsaLangBound) return;
      btn.dataset.zsaLangBound = '1';
      btn.addEventListener('click', toggle);
    });
    apply(document.body);

    if (global.MutationObserver && document.body) {
      var raf = 0;
      var obs = new MutationObserver(function () {
        if (isApplying || currentLang !== 'bn') return;
        global.cancelAnimationFrame(raf);
        raf = global.requestAnimationFrame(function () { apply(document.body); });
      });
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.i18n = {
    getLang: function () { return currentLang; },
    setLang: setLang,
    toggle: toggle,
    t: function (en, bn) { return currentLang === 'bn' && bn ? bn : (translateText(en) && currentLang === 'bn' ? translateText(en) : en); },
    apply: apply
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire, { once: true });
  } else {
    wire();
  }
})(typeof window !== 'undefined' ? window : globalThis);
