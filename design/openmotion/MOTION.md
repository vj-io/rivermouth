# Rivermouth titles and end card

Package: rivermouth-titles, version 0.1.0. Motion Package contract: 0.2.
Status: a working OpenMotion project, rendered and used in the Rivermouth demo film. The rest of that film was not made in OpenMotion.

## Purpose and provenance

Opens and closes the demo video of Rivermouth, a river with its own inbox and agent, for hackathon judges who have never heard of it. By the end of the titles they know what happened in Toledo, which river fed it, what the city tried, and what we tried instead. Everything here was made for this project; there is no reference film.

## Design

Design source: [DESIGN.md](DESIGN.md).

Its colours, its two typefaces and its rule about them are the visual authority: Newsreader Italic for water, Archivo for land. Video adaptation: type runs larger than the web sizes (44 to 330 px on a 1920 by 1080 frame), and the page's two bank colours are not used, only white, ink and the river. Magenta appears once, on the at sign.

## Brand and material

| On screen | Source |
| --- | --- |
| 2 August 2014, "Do not drink", about 400,000 people, a little over two days | CDC, MMWR 65(35): https://www.cdc.gov/mmwr/volumes/65/wr/pdfs/mm6535a1.pdf |
| The Maumee is the main source of the phosphorus behind the blooms | NOAA/NCCOS: https://repository.library.noaa.gov/view/noaa/25954 |
| Lake Erie Bill of Rights, February 2019, about 61% yes; declared invalid February 2020 | Ohio Attorney General release; Michigan Public, 28 February 2020 |
| The shape of the river | USGS network course, 293 km, from `config/river-lines.json` in the repository. It is not redrawn by hand. |

The at sign and the signature "Maumee" are drawn for this project as single strokes. No handwriting font is used. The fonts carry the SIL Open Font License; GSAP carries its own licence (see `assets/GSAP-NOTICE.txt`).

## Story

One pen line, never lifted. It draws a glass of water, runs down to the river's source and becomes the river, underlines the Lake Erie Bill of Rights and strikes it out, turns into an at sign, and passes under the name. In the end card it is the river again, and then the river's signature.

## Motion and sound

Seconds, at 30 frames a second. No time is written by hand: `assets/timing.js` holds when each sentence of the narration starts and ends, and a cue such as `1a@0.6` in `data-in` means 60% of the way through sentence 1a. The build turns cues into `data-start` and `data-duration`.

- The line: `assets/line.js`. Its width follows the pen's speed, slow is wide. Tight turns take longer.
- The camera moves once per thought and always starts from where it is. Holds push in 3 to 7%.
- Words rise 26 px over 0.55 s and then stay still to be read.
- Both scenes start or end on the same pose, a flat line across the middle of the frame, so they join the rest of the film without a cut.
- The project is silent. Voice, score and the sound of the pen are added when the film is assembled.

## Invariants and inputs

Keep the unbroken line, the real course, the single accent and the source for every claim. A new narration changes `assets/timing.js` only. Another river changes `assets/course.js` and the signature.

## Review

Look at a full-size still of each scene, both joins, and the whole thing with sound. Check that no lettering is cut at the start or the end of a hold.
