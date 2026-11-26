# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Roblox players using Chrome (and other Chromium browsers). Starting with the creator and their friends; a public release (e.g. Chrome Web Store) is planned later, so the audience will widen to any Roblox player, including younger ones.

## Product Purpose

Flora is an alternative front-end for the Roblox website, delivered as a browser extension. With it installed, roblox.com pages redirect to Flora's own pages, which use the player's existing Roblox session to show friends, games and profiles. Success: players prefer browsing Roblox through Flora over roblox.com and only leave it for things Flora doesn't do yet.

## Positioning

Social-first, calm, fast and customizable: friends and what they're playing come first, the interface is free of ads and clutter, navigation is quick, and players will be able to set their own colors and themes.

## Operating Context

- Runs as a Chrome MV3 extension page (`app.html`); roblox.com URLs redirect into it, and the original roblox.com path rides along in the hash.
- Login, purchases, account settings, game launch links and creator tools always stay on roblox.com.
- Every Flora page offers a way to open the same page on roblox.com.
- Games launch through Roblox's own launch link; Flora never modifies the Roblox client.

## Capabilities and Constraints

- Built so far: Home (friends with presence, favorite games), game pages with Play, profiles, and a "coming soon" page for everything else.
- Data comes from Roblox's public web APIs with the browser's existing session; Flora never reads or stores the login cookie.
- Not affiliated with Roblox; must not imitate Roblox's branding.
- Undecided: theme customization UI, search, and remaining sections (Discover, Marketplace, Avatar, Friends, Communities).

## Brand Commitments

- Name: Flora.
- Logo: the green eight-petal flower with a rounded-square center (`public/logo.png`, icons in `public/icon/`).
- Typeface: Nunito, with ExtraBold for headings and the wordmark.
- Default background: `#131513`.
- All colors are tokens so users can theme Flora later.

## Evidence on Hand

No testimonials, user counts or press. Don't invent any.

## Product Principles

1. Friends first: what your friends are doing is always one glance away.
2. Calm over loud: no ads, no clutter, nothing competing for attention.
3. Fast to move around: few clicks, quick navigation.
4. Yours to tune: every color is a token that a theme can override.
5. Never a dead end: anything Flora lacks opens on roblox.com.
