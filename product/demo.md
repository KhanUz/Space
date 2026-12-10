# The booth demo (Dec 13, 14:30)

Two phones, one laptop as the presenter, the wall on the venue's Wi-Fi or
a hotspot. The full loop below takes about a minute; rehearse it twice
before doors open.

## The 60-second script

1. **Open the public wall** (5 s). Campus news from the Bingyan feed, the
   weather, the time. Say: "one wall instead of five apps."
2. **Zoom in at my home** (10 s). The ring fills, the private wall
   lands centred: the clock, the next class from today's timetable, the
   weather repeated in a small widget.
3. **Make something there** (15 s). Middle-drag over two or three cells,
   left-click, add a note. Then open `code`, pick the rain preset and
   apply it to that card; the text stays readable behind the shader.
4. **Invite a friend** (10 s). Open `groups`, name the group, the code
   and the QR appear. The friend's phone scans it and lands on the
   group's shared wall midway between the two homes.
5. **Both pin a note live** (15 s). The friend types on their phone;
   it appears on the laptop's screen at once — no refresh anywhere.
6. **Back out through the edge** (5 s). Keep zooming out; the public wall
   takes you back, home markers still glowing.

## The fallback ladder (if something fails on stage)

1. **The Wi-Fi dies:** the presenter's phone starts a hotspot; both
   phones and the laptop rejoin it; the URL stays the same
   (`http://IP:3000`). The server never needed the internet except for
   the feed; without a key it runs in demo mode anyway.
2. **The feed key rate-limits mid-demo:** the pill already says
   `demo`; the news cards on the wall are seeded fixtures. Say so and
   move on — nothing breaks.
3. **A phone will not join:** the laptop alone runs the whole script;
   the invite step shows the QR to the audience instead of a scan.
4. **Chrome is gone (the laptop broke):** the phones open each other's
   walls directly; the canvas keeps a private wall even with no server
   (everything falls back to local storage).

## Before doors open (the pre-flight checklist)

- [ ] `docker compose up -d --build` on the server machine; `curl
      http://IP:3000/api/health` answers `{"ok":true}`.
- [ ] `docker compose exec app node scripts/seed.mjs` ran — alice, bob,
      their group, five public comments, news fixtures.
- [ ] `BINGYAN_API_KEY` present in the server's `.env` and the pill
      reads `campus news · live` (or accept `demo` and say why).
- [ ] Both phones open `http://IP:3000` and see the public wall.
- [ ] alice's account signs in on the laptop; bob's on the second phone
      (PIN 1234 for both).
- [ ] The invite popover makes a code and a QR on request; a scan lands
      on the group wall.
- [ ] `npm run verify` passed on the server machine before leaving.
- [ ] The server machine is plugged in; the laptop too; a spare
      charging cable is in the bag.
