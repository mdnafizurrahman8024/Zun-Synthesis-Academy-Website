export default async function run(page) {
  const desktop = await page.evaluate(() => ({
    viewport: innerWidth,
    sections: ['testimonials', 'faq', 'partners'].map(id => ({
      id,
      heading: document.querySelector(`#${id} h2`)?.textContent.trim(),
      cardCount: document.querySelectorAll(`#${id} article`).length,
    })),
    testimonialsSampleNote: document
      .querySelector('#testimonials')
      .innerHTML.includes('EDITABLE SAMPLE FEEDBACK'),
    partnerContactLink: document
      .querySelector('#partners a[href="#contact"]')
      ?.textContent.trim(),
    faqControls: [
      ...document.querySelectorAll('#faq button[aria-controls]'),
    ].map(button => ({
      label: button.textContent.trim(),
      expanded: button.getAttribute('aria-expanded'),
      region: !!document.getElementById(button.getAttribute('aria-controls')),
    })),
    themeToggle: !!document.querySelector('#themeToggle'),
    english: document.documentElement.lang === 'en',
    overflow: document.documentElement.scrollWidth > innerWidth,
  }));
  await page.screenshot({
    path: 'artifacts/zsa-new-sections-desktop.png',
    fullPage: false,
  });
  await page.locator('#faqQuestion1').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const faqOpened = await page
    .locator('#faqQuestion1')
    .getAttribute('aria-expanded');
  const faqVisible = await page.locator('#faqAnswer1').isVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(300);
  const mobile = await page.evaluate(() => ({
    viewport: innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    overflow: document.documentElement.scrollWidth > innerWidth,
    testimonialColumns: getComputedStyle(
      document.querySelector('#testimonials .grid'),
    ).gridTemplateColumns,
    faqWidth: Math.round(
      document.querySelector('#faq').getBoundingClientRect().width,
    ),
    partnersWidth: Math.round(
      document.querySelector('#partners').getBoundingClientRect().width,
    ),
  }));
  await page.screenshot({
    path: 'artifacts/zsa-new-sections-mobile.png',
    fullPage: false,
  });
  const dark = await page.evaluate(() => {
    document.documentElement.classList.add('dark');
    const values = {
      bodyBackground: getComputedStyle(
        document.querySelector('#testimonials article'),
      ).backgroundColor,
      cardText: getComputedStyle(
        document.querySelector('#testimonials blockquote'),
      ).color,
      faqText: getComputedStyle(document.querySelector('#faq button')).color,
      partnerText: getComputedStyle(document.querySelector('#partners p'))
        .color,
    };
    document.documentElement.classList.remove('dark');
    return values;
  });
  const defaultTheme = await page.evaluate(() => ({
    cardBackground: getComputedStyle(
      document.querySelector('#testimonials article'),
    ).backgroundColor,
    cardText: getComputedStyle(
      document.querySelector('#testimonials blockquote'),
    ).color,
    faqText: getComputedStyle(document.querySelector('#faq button')).color,
    partnerText: getComputedStyle(document.querySelector('#partners p')).color,
  }));
  return {
    desktop,
    faqKeyboardActivation: { expanded: faqOpened, visible: faqVisible },
    mobile,
    defaultTheme,
    dark,
  };
}
