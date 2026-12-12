# The booth demo (Dec 13, 14:30)

One laptop as the presenter and a second PC or laptop as the friend, both
on the venue's LAN, each in Chrome. The wall is PC-only for the demo: a
mouse and a keyboard, no touch. The full loop below takes about a minute;
rehearse it twice before doors open.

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
   and the QR appear. The friend types the eight-character code on the
   second machine and lands on the group's shared wall midway between
   the two homes.
5. **Both pin a note live** (15 s). The friend writes on their machine;
   it appears on the presenter's screen at once — no refresh anywhere.
6. **Back out through the edge** (5 s). Keep zooming out; the public wall
   takes you back, home markers still glowing.

## The fallback ladder (if something fails on stage)

1. **The LAN dies:** a phone hotspot still works as the network — the
   two computers join it, and the URL stays the same (`http://IP:3000`).
   The server never needed the internet except for the feed; without a
   key it runs in demo mode anyway.
2. **The feed key rate-limits mid-demo:** the pill already says
   `demo`; the news cards on the wall are seeded fixtures. Say so and
   move on — nothing breaks.
3. **The second machine will not join:** the presenter's machine alone
   runs the whole script in two browser windows side by side — one
   signed in as alice, one as bob — and the invite step shows the code
   and QR to the audience instead.
4. **Chrome is missing or too old** (the wall is empty): check the
   version first (`chrome://version`, needs 157 or later); keep a second
   browser copy on a USB stick. The wall also runs with no server at
   all from the built files (everything falls back to local storage).

## Before doors open (the pre-flight checklist)

- [ ] `docker compose up -d --build` on the server machine; `curl
      http://IP:3000/api/health` answers `{"ok":true}`.
- [ ] `docker compose exec app node scripts/seed.mjs` ran — the admin
      and user accounts (PIN 1234 for both), their group (code
      `demo42`), and the notes and comments on its wall (one expiring
      an hour after the seed). Nothing goes on the public wall: the
      admin's cards and the live news are what is shown there.
- [ ] `BINGYAN_API_KEY` present in the server's `.env` and the pill
      reads `campus news · live` (or accept `demo` and say why).
- [ ] Both machines run Chrome 157 or later and open `http://IP:3000`
      to the public wall.
- [ ] alice's account signs in on the presenter's machine; bob's on the
      second one (PIN 1234 for both).
- [ ] The invite popover makes a code and a QR on request; typing the
      code on the other machine lands on the group wall.
- [ ] The group wall's expiring comment is still up at demo time (it
      lives an hour after the seed; running the seed again on the same
      world duplicates its cards, so reset the world for a new one).
- [ ] `npm run verify` passed on the server machine before leaving.
- [ ] The server machine is plugged in; so is the presenter's; a spare
      charging cable is in the bag.
