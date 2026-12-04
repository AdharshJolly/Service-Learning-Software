import { test, expect, type Page } from '@playwright/test';
import { APP, USERS, resetAccountState, uiLogin } from './support/fixtures';

/**
 * Design-system accessibility regression: measured directly in the browser (no axe dependency).
 * Text contrast (WCAG 1.4.3), control boundary contrast (1.4.11), horizontal overflow and touch-target size (<1024px).
 */
const ROUTES: Array<{ user: { email: string }; path: string }> = [
  { user: USERS.studentA, path: '/student/dashboard' },
  { user: USERS.studentA, path: '/student/progress' },
  { user: USERS.studentA, path: '/student/visits' },
  { user: USERS.faculty1, path: '/faculty/dashboard' },
  { user: USERS.admin, path: '/admin/dashboard' },
  { user: USERS.admin, path: '/admin/users' },
];

interface Measurement {
  textFails: Array<{ text: string; ratio: number; need: number }>;
  controlFails: Array<{ control: string; ratio: number }>;
  overflow: number;
  smallTargets: string[];
}

async function measure(page: Page, belowLg: boolean): Promise<Measurement> {
  return page.evaluate((touch) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const cx = cv.getContext('2d', { willReadFrequently: true })!;
    const rgba = (s: string): number[] => {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = '#000';
      cx.fillStyle = s;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (f: number[], b: number[]) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
    const bgOf = (el: Element) => {
      const chain: number[][] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3] > 0) chain.push(c);
        if (c[3] >= 1) break;
      }
      let base = [255, 255, 255, 1];
      if (!chain.length || chain[chain.length - 1][3] < 1) {
        base = rgba(getComputedStyle(document.body).backgroundColor);
        if (base[3] < 1) base = over(base, [255, 255, 255, 1]);
      }
      for (let i = chain.length - 1; i >= 0; i--) base = over(chain[i], base);
      return base;
    };
    const lum = (c: number[]) => {
      const f = (v: number) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const ratio = (a: number[], b: number[]) => {
      const x = lum(a);
      const y = lum(b);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const out: Measurement = { textFails: [], controlFails: [], overflow: 0, smallTargets: [] };
    out.overflow = document.documentElement.scrollWidth - window.innerWidth;

    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3 && n.textContent?.trim())
        .map((n) => n.textContent!.trim())
        .join(' ');
      if (own && !(el as HTMLButtonElement).disabled) {
        const bg = bgOf(el);
        const fg = over(rgba(cs.color), bg);
        const size = parseFloat(cs.fontSize);
        const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
        const need = large ? 3 : 4.5;
        const got = ratio(fg, bg);
        if (got < need) out.textFails.push({ text: own.slice(0, 40), ratio: +got.toFixed(2), need });
      }
      if (el.matches('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')) {
        const control = el as HTMLInputElement;
        // Grid cells inside a table use the cell divider as their boundary by design.
        // A native select always matches :read-only, so only text inputs honour that flag.
        const editable = el.tagName === 'SELECT' || !control.readOnly;
        if (editable && !control.disabled && !el.closest('table, [role=grid]')) {
          const bg = bgOf(el.parentElement ?? el);
          const got = ratio(over(rgba(cs.borderTopColor), bg), bg);
          if (parseFloat(cs.borderTopWidth) > 0 && got < 3) {
            out.controlFails.push({ control: `${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.id ?? ''}]`, ratio: +got.toFixed(2) });
          }
        }
      }
      if (touch && el.matches('button, select, input:not([type=hidden]):not([type=checkbox]):not([type=radio])')) {
        if ((el as HTMLButtonElement).disabled) continue;
        if (r.height < 43.5 || r.width < 43.5) {
          out.smallTargets.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      }
    }
    return out;
  }, belowLg);
}

for (const theme of ['light', 'dark'] as const) {
  for (const width of [320, 390, 1440]) {
    test.describe(`accessibility ${theme} ${width}px`, () => {
      test.use({ viewport: { width, height: 900 } });
      test.beforeEach(async ({ page }) => {
        await resetAccountState();
        await page.addInitScript((t) => {
          try { localStorage.setItem('theme', t); } catch { /* storage unavailable */ }
        }, theme);
      });

      for (const [email, routes] of Object.entries(
        ROUTES.filter((route) => width !== 320 || route.path.startsWith('/student/')).reduce<Record<string, string[]>>((acc, r) => ((acc[r.user.email] ??= []).push(r.path), acc), {}),
      )) {
        test(`${email}: contrast, boundaries, overflow and targets hold`, async ({ page }) => {
          await uiLogin(page, email);
          await page.waitForURL(/dashboard/);
          for (const path of routes) {
            await page.goto(`${APP}${path}`);
            await page.waitForLoadState('networkidle');
            await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^((?!dark).)*$/);
            const m = await measure(page, width < 1024);
            expect.soft(m.overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(0);
            expect.soft(m.textFails, `${path} text contrast`).toEqual([]);
            expect.soft(m.controlFails, `${path} control boundary contrast`).toEqual([]);
            expect.soft(m.smallTargets, `${path} touch targets`).toEqual([]);
          }
        });
      }
    });
  }
}
