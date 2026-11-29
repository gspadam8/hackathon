# ProposalForge AI

Generate a six-section B2B proposal from a short brief with Gemini, edit it inline, and email it to a client through Brevo.

## Structure
- `public_html/` : web root (index.html, generate.php, send.php)
- `private/config.example.php` : template for secrets. Copy to `private/config.php`.

## Setup
1. Copy `private/config.example.php` to `private/config.php` and add your keys.
2. Upload `public_html/` contents to your host's web root.
3. Upload `private/config.php` to the `private/` folder next to `public_html/`, outside the web root if your host allows it.
4. Open `index.html` in your browser.

## Requirements
- PHP 7.4+ with the cURL extension
- Gemini API key (Google AI Studio)
- Brevo API key and a verified sender address
