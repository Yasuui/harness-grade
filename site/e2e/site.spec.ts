import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const SHA = "b".repeat(40);
const FILES: Record<string, string> = {
  "AGENTS.md": "Run `npm test`. Read [the guide](docs/guide.md) and `src/parser.ts`.\n",
  "CLAUDE.md": "Read AGENTS.md first.\n",
  "package.json": '{"scripts":{"test":"node --test"}}',
  "src/index.ts": "",
};

/** Stands in for GitHub, so the tests do not depend on the network or on its rate limit. */
async function github(page: Page, status = 200) {
  const asked: string[] = [];
  await page.route("https://api.github.com/**", (route) => {
    const url = route.request().url();
    asked.push(url);
    const headers = { "access-control-allow-origin": "*", "access-control-expose-headers": "*", ...(status === 403 ? { "x-ratelimit-remaining": "0" } : {}) };
    if (status !== 200) return route.fulfill({ status, headers, body: "{}" });
    if (url.includes("/commits/")) return route.fulfill({ headers, body: SHA });
    return route.fulfill({ headers, json: { tree: Object.keys(FILES).map((path) => ({ path, type: "blob", mode: "100644" })) } });
  });
  await page.route("https://raw.githubusercontent.com/**", (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.split(`${SHA}/`)[1] ?? "");
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: FILES[path] ?? "" });
  });
  return asked;
}

test("shows a real example before anyone types, with nothing logged and nothing overflowing", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What do your agents actually read?");
  await expect(page.getByRole("region", { name: /Report for/ })).toContainText("/100");
  await expect(page.getByRole("button", { name: "Grade it" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("grades a repository and links to the exact line", async ({ page }) => {
  const asked = await github(page);
  await page.goto("/");
  await page.getByLabel("Public GitHub repository").fill("https://github.com/acme/widgets");
  await page.keyboard.press("Enter");
  const report = page.getByRole("region", { name: "Report for acme/widgets" });
  await expect(report).toBeVisible();
  await expect(report).toContainText("docs/guide.md: not in the repository");
  await expect(report).toContainText("1 more reference worth a look (not scored)");
  await expect(report).toContainText("Claude Code reads CLAUDE.md instead of AGENTS.md");
  await expect(report.getByRole("link", { name: "AGENTS.md:1" }).first()).toHaveAttribute("href", `https://github.com/acme/widgets/blob/${SHA}/AGENTS.md?plain=1#L1`);
  await expect(page).toHaveURL(/repo=acme%2Fwidgets/);
  expect(asked).toHaveLength(2);
  await page.goBack();
  await expect(page.getByRole("region", { name: /Report for/ })).toContainText("Example, saved at commit");
});

test("opens a shared link", async ({ page }) => {
  await github(page);
  await page.goto(`/?repo=acme/widgets@${SHA}`);
  await expect(page.getByRole("region", { name: "Report for acme/widgets" })).toBeVisible();
});

for (const [status, words] of [[404, "Could not find acme/widgets"], [403, "limit for unsigned requests"]] as const) {
  test(`explains a ${status} and keeps what was typed`, async ({ page }) => {
    await github(page, status);
    await page.goto("/");
    const box = page.getByLabel("Public GitHub repository");
    await box.fill("acme/widgets");
    await page.getByRole("button", { name: "Grade it" }).click();
    await expect(page.locator("#problem")).toContainText(words);
    await expect(box).toHaveValue("acme/widgets");
    await expect(page.getByRole("button", { name: "Grade it" })).toBeEnabled();
  });
}

test("refuses something that is not a repository without asking GitHub", async ({ page }) => {
  const asked = await github(page);
  await page.goto("/");
  await page.getByLabel("Public GitHub repository").fill("not a repo");
  await page.getByRole("button", { name: "Grade it" }).click();
  await expect(page.locator("#problem")).toContainText("does not look like a GitHub repository");
  expect(asked).toHaveLength(0);
});

test("has no accessibility violations axe can find", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await github(page);
  await page.goto("/");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.goto("/?repo=acme/widgets");
  await expect(page.getByRole("region", { name: "Report for acme/widgets" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("drops characters that could reorder what a repository says", async ({ page }) => {
  await github(page);
  await page.route("https://raw.githubusercontent.com/**/AGENTS.md", (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: "Run `npm test`. Read [the \u202eguide](docs/\u2066guide.md).\n" }));
  await page.goto("/?repo=acme/widgets");
  const report = page.getByRole("region", { name: "Report for acme/widgets" });
  await expect(report).toContainText("guide.md");
  expect(await report.textContent()).not.toMatch(/[\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/);
});
