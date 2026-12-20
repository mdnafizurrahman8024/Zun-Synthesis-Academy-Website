export default async function run(page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForSelector('#activities');
  const desktop = await page.evaluate(() => ({
    activitiesHeading: document
      .querySelector('#activities h2')
      ?.textContent.trim(),
    activitiesEyebrow: document
      .querySelector('#activities > div > div > p')
      ?.textContent.trim(),
    activityCards: document.querySelectorAll('#activities article').length,
    activityColumns: getComputedStyle(
      document.querySelector('#activities .grid'),
    ).gridTemplateColumns,
    mentorsHeading: document.querySelector('#mentors h2')?.textContent.trim(),
    mentorsEyebrow: document
      .querySelector('#mentors > div > div > p')
      ?.textContent.trim(),
    mentorCards: document.querySelectorAll('#mentors article').length,
    leadProfile: document
      .querySelector('#mentors article h3')
      ?.textContent.trim(),
    placeholders: document.querySelectorAll('#mentors article .uppercase')
      .length,
    themeTogglePresent: Boolean(document.querySelector('#themeToggle')),
    darkModeTokensPresent: document
      .querySelector('#mentors')
      .className.includes('dark:'),
    language: document.documentElement.lang,
  }));
  await page.screenshot({
    path: 'artifacts/zsa-sections-desktop.png',
    fullPage: false,
  });
  await page.setViewportSize({ width: 375, height: 812 });
  const mobile = await page.evaluate(() => ({
    viewport: innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    overflow: document.documentElement.scrollWidth > innerWidth,
    activityColumns: getComputedStyle(
      document.querySelector('#activities .grid'),
    ).gridTemplateColumns,
    mentorColumns: getComputedStyle(document.querySelector('#mentors .grid'))
      .gridTemplateColumns,
  }));
  await page.screenshot({
    path: 'artifacts/zsa-sections-mobile.png',
    fullPage: false,
  });
  return { desktop, mobile };
}
