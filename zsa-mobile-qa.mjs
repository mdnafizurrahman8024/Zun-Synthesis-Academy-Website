export default async function run(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#core-tracks article').first().waitFor();
  return await page.evaluate(() => ({
    viewport: innerWidth,
    bodyWidth: document.body.scrollWidth,
    documentWidth: document.documentElement.scrollWidth,
    horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    tracksGridColumns: getComputedStyle(
      document.querySelector('#core-tracks .grid'),
    ).gridTemplateColumns,
    verificationFormDirection: getComputedStyle(
      document.querySelector('#quickCertificateVerifyForm'),
    ).flexDirection,
    trackCards: document.querySelectorAll('#core-tracks article').length,
    navVerify: document
      .querySelector('nav a[href="/verify.html"]')
      ?.textContent.trim(),
  }));
}
