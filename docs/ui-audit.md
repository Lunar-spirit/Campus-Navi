# Viewer interface audit

What changed in the visitor app, and why. The layout is the same: map on top, floor on the left, map buttons on the
right, a sheet with the search or the directions below. It is now called **Classic**. Pictures (375 × 812):
[before](screenshots/before/), [after](screenshots/after/), [Minimal layout](screenshots/minimal/). Retake them with
`npm run screenshots:ui`.

## In numbers

| Screen | Before | After |
| --- | --- | --- |
| Buttons on the map while navigating | 11 (3 floors, 6 map buttons, I'm lost, Overview) | 6 (floor chip, More, compass, 3D, I'm lost, Overview) |
| Controls in the directions sheet above the instruction | 9 (step-free, favourite, voice, share, 4 modes, step list) | 2 (mode, step list) |
| Links and buttons under the search on the home screen (besides the quick chips) | 5 | 1 |

## Every change

| Screen | Change | Principle |
| --- | --- | --- |
| All | A **More** button holds what is rarely used: share, favourite, voice, step-free, map direction, timetable, exam seat, report, tours, exits, Display & accessibility | Progressive disclosure |
| All | Floor buttons became one **floor chip** with the floor's name; a tap lists the floors. The dot still says you are on another floor | Fewer simultaneous choices |
| All | Six map buttons became three. Facing / Route up / North up / Free are named choices in More; the compass button shows north and turns the map back | Fewer simultaneous choices |
| All | The sheet is shorter, so the map gets the space | Content first |
| All | One set of line icons in one weight, one main button style, one secondary style, one chip style | Consistency |
| All | Four text sizes (12, 14, 16, 20) and spacing in steps of 4, both from the theme | One type and spacing scale |
| All | Every button is at least 44 px, checked in both layouts, every mode and every density | Thumb zone |
| All | Drag or tap the sheet's handle to make it small or open | Content first |
| Home | "Scan a sticker to start" is the only main button; the links under it moved to More | One primary action |
| Home, sticker | "You are here" is a plain line, not a coloured box | Clear hierarchy |
| Search | Opens the same way; room names line up in one column | Consistency |
| Navigation | One quiet line for destination, mode and step number. Then the instruction, large; the next turn and distance; then progress | Clear hierarchy |
| Navigation | The mode switch opens from its chip instead of always showing 4–5 choices | Progressive disclosure |
| Navigation | Arrival time next to the distance | Clear hierarchy |
| Navigation | The main button is wider than Back in every mode | One primary action, thumb zone |
| Navigation | Map buttons fade back after 4 seconds of walking and return on a touch. Not with high contrast | Content first, motion with a purpose |
| Walk | The button says what to do, "Hold to walk". The speed moved into the mode panel | Clear hierarchy, progressive disclosure |
| Arrival | Back and a greyed-out Next are gone; "Go somewhere else" is the one big button | One primary action |
| Camera guide | One way back, "Map", instead of "Map" and "Exit camera" | Fewer simultaneous choices |
| Camera guide, Auto | Shorter help text | Clear hierarchy |
| Scanner | Close moved from the top corner to a wide button at the bottom | Thumb zone |
| Choose where you start | "Report it" moved to More | One primary action |
| Settings | Themes are one row to swipe, so text size, contrast and motion show without scrolling; Done stays at the bottom | Progressive disclosure, thumb zone |
| Settings | Layout, text size and density use the same picker | Consistency |
| Screen readers | More, the floor list and the settings are proper dialogs: focus moves in and comes back, Escape closes | Consistency |

## Deliberately not changed

- "I'm lost" stays on the map in Classic: someone who needs it should not have to look for it.
- Motion that explains something stays: the flowing route, the map turning at a corner, the unfolding mini map.
- The camera screens keep their look; they were already just the path and one button.

## Minimal

The same parts with less on screen: a search bar and More on the home screen; the instruction, distance and buttons while
navigating. Modes, the step list, floors, Overview, 3D and "I'm lost" are all in More.
