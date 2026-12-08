# Fonts

Self-hosted so `next build` (and the Docker image build) never fetches from Google Fonts.
Loaded in `../layout.tsx` with `next/font/local`.

| File | Family | Weights | Source |
| --- | --- | --- | --- |
| `InstrumentSans-Variable.woff2` | Instrument Sans | 400-600 (variable) | Google Fonts, latin subset |
| `SourceSerif4-Variable.woff2` | Source Serif 4 | 500-700 (variable) | Google Fonts, latin subset |
| `DMMono-Regular.woff2` | DM Mono | 400 | Google Fonts, latin subset |
| `DMMono-Medium.woff2` | DM Mono | 500 | Google Fonts, latin subset |

All four are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org).

To update: request `https://fonts.googleapis.com/css2?family=<Family>:wght@<range>` with a modern
browser user agent, take the `/* latin */` block's `woff2` URL and replace the file here.
