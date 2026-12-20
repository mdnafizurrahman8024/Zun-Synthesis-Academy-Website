export default async function run(page) {
  const desktop = await page.evaluate(() => ({
    title: document.title,
    verifyHeading: document
      .querySelector('#verifyCertificateTitle')
      ?.textContent.trim(),
    verifySubtitle: document
      .querySelector(
        '#verify-certificate p.text-sm, #verify-certificate p.sm\\:text-base',
      )
      ?.textContent.trim(),
    placeholder: document
      .querySelector('#quickCertificateId')
      ?.getAttribute('placeholder'),
    formAction: document
      .querySelector('#quickCertificateVerifyForm')
      ?.getAttribute('action'),
    navbarVerify: [...document.querySelectorAll('nav a')].some(
      a => a.textContent.trim() === 'Verify',
    ),
    tracksHeading: document
      .querySelector('#coreTracksTitle')
      ?.textContent.trim(),
    cards: document.querySelectorAll('#core-tracks article').length,
    trackNames: [...document.querySelectorAll('#core-tracks article h3')].map(
      h => h.textContent.trim(),
    ),
    bodyWidth: document.body.scrollWidth,
    viewportWidth: window.innerWidth,
    themeToggle: Boolean(document.querySelector('#themeToggle')),
    overflowDesktop: document.documentElement.scrollWidth > window.innerWidth,
  }));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(250);
  const mobile = await page.evaluate(() => ({
    bodyWidth: document.body.scrollWidth,
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth,
    verificationFormWidth: Math.round(
      document
        .querySelector('#quickCertificateVerifyForm')
        .getBoundingClientRect().width,
    ),
    tracksGridColumns: getComputedStyle(
      document.querySelector('#core-tracks .grid'),
    ).gridTemplateColumns,
  }));
  const input = page.locator('#quickCertificateId');
  await input.fill('ZSA-2026-NGS001');
  await page.getByRole('button', { name: 'Verify Now' }).click();
  await page.waitForLoadState('domcontentloaded');
  return {
    desktop,
    mobile,
    verificationNavigation:
      new URL(page.url()).pathname + new URL(page.url()).search,
  };
}
