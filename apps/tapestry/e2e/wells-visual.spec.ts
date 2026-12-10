import { expect, test } from '@playwright/test';

test('Tapestry mounts the primary navigation and welcome experience', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Wells' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activity' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Profile' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Welcome to Tapestry' })).toBeVisible();
});

test('Tapestry has no viewport-level horizontal overflow on phone, tablet or desktop widths', async ({ page }) => {
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(dimensions.document, `document overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);
    expect(dimensions.body, `body overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);
  }
});

test('Tapestry touch controls meet the 44px minimum and reduced motion is respected', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const undersized = await page.locator('.sheet .pill, .sheet .btn:not(.big), .sheet .seg button').evaluateAll((nodes) =>
    nodes.filter((node) => { const rect = node.getBoundingClientRect(); return rect.height > 0 && rect.height < 44; }).map((node) => ({
      text: node.textContent?.trim(), height: node.getBoundingClientRect().height,
    })),
  );
  expect(undersized).toEqual([]);
  const animationDuration = await page.locator('.sheet').evaluate((el) => getComputedStyle(el).animationName);
  expect(animationDuration === 'none').toBeTruthy();
});


test('Tapestry theme choices update the active theme without layout overflow', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('dialog', { name: 'Welcome to Tapestry' })).toBeVisible();
  await page.keyboard.press('Escape'); // dismiss first-run sheet without changing its saved choices
  await page.getByRole('button', { name: 'Profile' }).click();
  for (const [label, theme] of [['Light', 'light'], ['Dark', 'dark'], ['Colour', 'field']] as const) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const width = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
    expect(width.page).toBeLessThanOrEqual(width.viewport);
  }
});

test('capture mobile and desktop first-run, home and profile review surfaces', async ({ page }, testInfo) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('about:blank');
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('tapestry');
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Tapestry database deletion was blocked'));
    }));
    await page.goto('/');
    await expect(page.getByRole('dialog', { name: 'Welcome to Tapestry' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await testInfo.attach(`tapestry-home-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Profile' }).click();
    await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
    await testInfo.attach(`tapestry-profile-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    for (const [label, theme] of [['Light', 'light'], ['Dark', 'dark'], ['Colour', 'field']] as const) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await testInfo.attach(`tapestry-${theme}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    }
  }
});
