# The Rivermouth film

A demo of 2:25 or so, 1920×1080 at 30 frames a second, for hackathon judges on a Devpost page. Limit 3:00. `script.json` is the only script and the measured voice is the only clock: change a line, or delete one, and everything after it moves.

## Story

A city was told not to drink its water. The river that fed the bloom had no way to be written to. The city tried a law and lost it. So the river got an address. Then one letter goes all the way through: someone writes, the river checks, a person approves, the case refuses to die quietly, and anyone can check the record.

One line draws all of it and never lifts. It is a glass, the real course of the Maumee, an underline and a strike, an at sign, the frame of every screen, real gauge readings between two of them, and at the end a signature. The accent colour appears once, on the at sign.

## Shots

| Line | Take | What is on screen | What it is for |
| --- | --- | --- | --- |
| 1 to 3 | Titles (OpenMotion) | The warning, the river, the law, the address, the name | Why this matters, in 30 seconds |
| 4 | `letter` | The Maumee's page, a letter typed into its form and sent, the page that answers | A real person can use it |
| 5 | `letter` | The agent's steps: the Waterville gauge, the rain, the permits upstream; then the reply, read from the top | It does real work with real data |
| 6 | `approve` | The drafted complaint, "We are not asserting a source", the note that only people choose the address, the approval, the sandbox stamp | It is safe |
| 7 | `silence` | The guardian allows reminders, the demo clock moves 3 days, the case page counts them, the answer, the desk where the guardian ends the case | It keeps at it, with a person's leave |
| 8 | `ledger` | The check passing, one word changed in a copy, the check failing at that entry | It can be checked |
| 9 | `storm` | The replay band with its dates, turbidity and flow rising together, "Explained by a storm" | It knows when to stay quiet |
| 10 | `warning` | The replayed event marked unexplained, the network, the letter to Lake Erie with its sender checked | Agents writing to agents |
| 11 | `yours` | Coordinates of Saint Louis typed in, the map, the Mississippi's gauge | It is not a one-river demo |
| 12 | A card | The four names | Credit |
| 13 | End card (OpenMotion) | The river again, its signature, the name | The line to remember |

`video/film/` holds lines 4 to 12. A line without footage gets a stand-in board that says so on the board and in the corner of every frame, and the file is then called `rivermouth-animatic-stand-in.mp4`; with none left it is `rivermouth-film.mp4`.

Waits are cut, never hidden: where a take leaves out 3 seconds or more, the board says how much later the next picture is, from the time the recorder measured. The letter and its writer are invented, and the guardian on screen is called Demo Guardian, because no real guardian read these letters; the park is a real public place. The recorder types faster than a person.

## Claims

Every claim on screen or in the voice. "Film it" means the product must do it in the take; if it does not, the line is cut.

| Line | Claim | Source |
| --- | --- | --- |
| 1 | 2 August 2014, about 400,000 people around Toledo told not to drink their water, for a little over two days, because of a toxin from a bloom | CDC, MMWR 65(35), https://www.cdc.gov/mmwr/volumes/65/wr/pdfs/mm6535a1.pdf; Christian Science Monitor, 2 August 2014 |
| 1 | The Maumee fed the bloom; it is the main source of the phosphorus behind the lake's blooms | NOAA/NCCOS, https://repository.library.noaa.gov/view/noaa/25954 |
| 1 | The shape of the river | USGS network course, `config/river-lines.json` |
| 2 | In February 2019 Toledo voted to give Lake Erie legal rights, about 61% yes | Ohio Attorney General release; Michigan Public, 28 February 2020 |
| 2 | A year later a federal judge declared it invalid (27 February 2020) | The same two |
| 2 | We gave the river an email address | Film it: the inbox must exist. Until then only the name "maumee" and an at sign are shown, no address |
| 4 | Anyone can write to the river | Film it |
| 5 | It checks the government gauge, the flow and the rain | Film it: USGS 04193500 at Waterville, and the rain source the page names |
| 5 | It walks the network upstream and reads the public permit records | Film it, with the source links in view |
| 5 | It says what it knows, what it doesn't and what happens next | Film it: all three parts of one reply. The reply is written anew each time, so read it before the take is used |
| 6 | It names no culprit; the model never chooses who gets it | Film the letter and the registry label; tests named in the README |
| 6 | The report goes nowhere until a human guardian approves it (the answer to the person who wrote, and letters between rivers, do go by themselves) | Film the approval; tests named in the README |
| 6 | The regulator is a sandbox inbox we own | Film the stamp |
| 7 | A guardian lets the river send reminders on a case ahead of time (each needs that, or an approval of its own); after three days on a demo clock it sends one; it reads the answer, asks no more, and only a guardian can end the case | Film the guardian ticking the box, and the demo band in view |
| 8 | Every step is sealed; change one word and the chain breaks; your browser checks it | Film the check passing, then failing on a changed copy |
| 9 | A real archived event, marked as weather | Film it with the replay band and its dates |
| 10 | It warns the water downstream | Film it |
| 11 | Put in a place in the United States and it looks for the nearest live gauge | Filmed with Saint Louis. A place can have no working gauge near it, so the line says "looks for" |
| 12 | On the live site, real inboxes from Agentboxd; in this film, Claude does the reasoning; hosted on Deployxa | `docs/agentboxd.md`, `docs/deployxa.md` and the README. The takes themselves are filmed on a local copy with a local mailbox, and its notice stays in view; Claude wrote the letters in them. The live site has no model key, so fixed rules answer there; the line says "in this film" for that reason |
| 12 | Titles built with OpenMotion | `docs/opendesign.md` |

The gauge shapes the line draws before lines 5 and 9 are USGS readings at Waterville from 16 to 25 December 2026 (`film/gauge.json`). They are drawing, not data: no number is read from them.

## Not in the film

The team, a talking head, the architecture, any address or web link that does not work yet, and the words "first" and "only" about ourselves.

## Sound

Kokoro, voice `af_heart`, speed 0.85, about 135 words a minute. Toledo, Maumee, Rivermouth, Agentboxd and OpenMotion are respelled for the voice in `script.json`; captions always print the real spelling. `build.py heard` has two transcribers listen to every sentence. One plucked melody and the sound of the pen are made in `score.py`; the pen follows the speed of the line in the pictures. Both step back under the voice. The mix is set to −14 LUFS with peaks under −1 dBTP.

## Build

```
export OPENMOTION=<a clone of OpenMotion, see docs/opendesign.md>
~/.claude/brag-scaled-venv/bin/python video/build.py all
```

This needs the brag-scaled plugin for the voice and for rendering lines 4 to 12, and ffmpeg. Everything it makes goes in `video/work/`, which is not committed.

To film: start the app with the demo controls on, `GUARDIAN_NAME='Demo Guardian'` and an empty database, wait until the river pages show readings, then

```
GUARDIAN_PASSCODE=... node video/record.mjs --base <address>
```

films every shot of `video/shots.mjs` in order and keeps five stills for a gallery in `video/work/stills/`; `--only approve,silence` films some of them again. A shot goes on from the one before: `letter` opens the case that `approve`, `silence` and `ledger` show. The passcode is only sent to the app's sign-in, before the camera runs. The camera steps one picture at a time, so a busy computer cannot make it stutter.

A line of `script.json` then pairs moments of the voice with events of a take:

```json
"footage": { "take": "letter",
  "warp": [["4a@0", "river"], ["4c@0", "typed"], ["4c@1+0.1", "sent"]],
  "look": [["4a@0.4", "ready"], ["4c@1", null]] }
```

`4a@0.4` is 40% of the way through the first sentence of line 4, and `"typed"` is an event the recorder waited for: that is when it is on screen. Between two pairs the take runs, faster if it must and never slower; if it has time left, the picture waits. `look` moves in on what the shot marked at that event; `null` is the whole window. `"hold"` keeps a board after its last word.
