# JY Trading Terminal

A free, static, browser-based personal stock charting and screening starter for US equities. It uses TradingView Lightweight Charts for rendering and Twelve Data for optional market data. No backend is required.

## Features in this starter

- Daily OHLCV candlestick chart
- History requests sized for approximately 1 year (260), 2 years (520), 5 years (1,300), or maximum available (up to 5,000) daily bars
- Moving averages: 10, 20, 40, 50, 100, 200
- Bollinger upper band overlay
- RSI(14), ATR(14), ADX(14) calculated locally
- Local watchlist and browser-only API-key storage
- Basic watchlist scanner using MA40, RSI and 52-week-high distance
- Demo candles when no API key is configured
- Responsive layout for desktop and mobile

## Important limitations

1. This is a first working foundation, not a full TradingView clone.
2. The scanner does **not** yet implement the user's complete W-shaped breakout rules. Its labels are screening observations only.
3. Twelve Data's free Basic plan has quotas and data entitlements that can change. The current pricing page lists 8 API credits/minute and 800/day for Basic. Check your own dashboard and terms.
4. A browser-only public site cannot keep an API key secret from its operator or from anyone who can inspect their own browser session. The key is not committed to GitHub, but requests are made from the browser. Do not use a key with permissions or quotas you cannot risk exposing. A server-side proxy would be needed to keep a key private, but that requires a backend.
5. Confirm market-data licensing before redistributing or publicly displaying market data. This project is intended for personal use.
6. Demo mode uses generated sample prices. Never use demo data for trading decisions.

## Run locally on macOS

1. Download and unzip this repository.
2. Open Terminal and change directory into the project folder:

   ```bash
   cd ~/Downloads/jy-trading-terminal
   ```

3. Start a local static server:

   ```bash
   python3 -m http.server 8000
   ```

4. Open <http://localhost:8000> in your browser.
5. Click **Data settings**, paste your Twelve Data API key, and save.

You can also open `index.html` directly, but using the local server is recommended.

## Deploy to GitHub Pages

1. Sign in to GitHub and create a new **Public** repository named `jy-trading-terminal` (or another name).
2. Upload `index.html`, `styles.css`, `app.js`, `README.md`, and `.nojekyll` to the repository root. Do not upload an API key.
3. In the repository, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Select branch `main` and folder `/ (root)`, then click **Save**.
6. Wait for the Pages deployment to finish. The site URL will be shown on the Pages settings screen, usually `https://YOUR-USERNAME.github.io/jy-trading-terminal/`.
7. Open the URL, click **Data settings**, and enter your API key in that browser.

Official guide: <https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site>

## Data provider setup

1. Create an account at <https://twelvedata.com/>.
2. Copy your API key from the dashboard.
3. In the terminal, click **Data settings** and paste the key.
4. Load a US ticker such as `AAPL`.

The app requests `/time_series` with `interval=1day`. If the provider returns an error, check the exact message, symbol support, quota, and plan entitlements in your Twelve Data dashboard.

## Project structure

```text
jy-trading-terminal/
├── index.html       # App layout and chart library CDN
├── styles.css       # Dark responsive interface
├── app.js           # Data requests, indicators, chart rendering, scanner
├── README.md        # Setup and deployment instructions
└── .nojekyll        # Prevents GitHub Pages Jekyll processing
```

## Next development milestones

- Add the exact W-shaped breakout rule engine after confirming pivot tolerances and candle confirmation rules.
- Add MA40/MA10 cross and pivot annotations on chart.
- Add CSV import/export and a local trade journal.
- Add a proper volume sub-chart and selectable indicator panes.
- Add caching and request scheduling to conserve free API credits.
- Add a server-side proxy only if a secure API-key workflow becomes necessary.

## License and attribution

The application code in this repository is provided under the MIT License. TradingView Lightweight Charts is a separate library under Apache License 2.0 and requires its attribution notice/link as specified by its license. Market data remains subject to Twelve Data and exchange terms.


## v0.4 - Custom indicators and drawing tools

- Six configurable moving averages: period, SMA/EMA type, visibility and color.
- RSI length, average length/type, and overbought/oversold levels.
- Manual three-anchor Trend-Based Fibonacci Extension (A, B, C).
- Drawing tools: trend line, horizontal line, horizontal ray, vertical line, extended line, rectangle, parallel channel and freehand.
- Drawings are stored locally per symbol in the browser. Indicator preferences are also browser-local.

Drawing workflow: choose a tool, then click the required point(s) on the price chart. Trend Fib requires three clicks: A (start), B (end of impulse), C (retracement). Use Cursor to return to normal chart interaction. Drawing tools are a lightweight first implementation; object selection/editing and advanced snapping are not yet included.
