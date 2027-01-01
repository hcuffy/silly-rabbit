import { chromium } from "playwright";
import { attachSessionCapture } from "../sessionCapture.js";

const FIXTURE_URL = "https://fixture.local/";

const browser = await chromium.launch();
const page = await browser.newPage();
await page.route(`${FIXTURE_URL}**`, (route) => route.fulfill({ contentType: "text/html", body: "<button>Save</button>" }));
const capture = await attachSessionCapture(page, new Date(), new URL(FIXTURE_URL).origin);
await page.goto(FIXTURE_URL);
await page.getByRole("button").click();
await page.waitForTimeout(500);
process.stdout.write(JSON.stringify(capture.getSteps()));
await browser.close();
