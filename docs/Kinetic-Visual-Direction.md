# Floating Lyrics --- Kinetic Typography Visual Direction

> **Document type:** Visual design specification / implementation
> reference\
> **Feature:** Kinetic Mode (transparent lyric overlay)\
> **Reference:** User-provided video, approximately 39.7 seconds\
> **Primary objective:** Translate the reference video's typography,
> composition, and motion language into a real-time transparent lyrics
> overlay.

------------------------------------------------------------------------

## 1. Design intent

Kinetic Mode treats lyrics as **animated graphic objects**, not
conventional subtitles. Words become the main visual material: they
enter, leave, scale, shift, blur, overlap, and change typographic
treatment in rhythm with the lyric progression.

The intended result is expressive, editorial, music-driven, and
deliberately composed. It should feel closer to a motion-graphics title
sequence than a karaoke interface.

### Non-negotiable constraints

1.  The overlay background must remain genuinely transparent.
2.  Do not render a singer, music video, photograph, video footage, or
    simulated stage background.
3.  Do not reproduce the reference video's TikTok branding, watermark,
    account handle, or end card.
4.  Preserve the reference's typography and motion language, not its
    source footage.
5.  The lyric layer and decorative graphic layer must be independently
    controllable.
6.  The existing Standard/Spotify-style two-line overlay must remain
    available and must not be broken by this feature.
7.  The feature must remain suitable for OBS Window Capture.

**Visual principle:** only the lyric typography and intentional graphic
accents should be visible. Everything else is alpha-transparent.

------------------------------------------------------------------------

## 2. What the reference actually looks like

The reference uses a monochrome performance-video treatment behind its
lyrics, but that footage is not part of the desired Floating Lyrics
output. The transferable visual system consists of:

-   High-contrast white typography against dark visual space.
-   Strong use of uppercase words.
-   A condensed, tall display type character for emphatic words.
-   A mix of filled and outlined letterforms.
-   Words arranged as separate visual units rather than one uniform
    sentence.
-   Uneven scale and weight to create a clear hierarchy.
-   Lyrics placed in changing positions around the composition.
-   Short, decisive transitions: scale, opacity, blur, movement, and
    staggered entrances.
-   Occasional simple graphic bursts or sharp geometric accents.
-   Deliberate moments where only one short word dominates the
    composition.

The reference alternates between several composition states. It does not
keep every lyric line in a fixed lower-third position. Some moments are
sparse and isolated; others build a multi-word cluster.

### Important interpretation

Do not turn every word into a random animation. The reference feels
energetic because each lyric moment has a deliberate hierarchy and
composition. Motion should emphasize the lyric, not compete with it.

------------------------------------------------------------------------

## 3. Visual identity

### 3.1 Overall character

  Attribute         Direction
  ----------------- --------------------------------------------------
  Mood              Expressive, bold, energetic, editorial
  Visual language   Kinetic typography / music motion graphics
  Palette           Primarily white, near-white, and transparent
  Contrast          High
  Density           Alternates between sparse and clustered
  Composition       Asymmetric, variable, intentionally art-directed
  Motion            Snappy, rhythmic, layered
  Background        Fully transparent
  Primary subject   Lyrics

Avoid a generic music-player aesthetic, rounded subtitle pills,
translucent panels, card containers, gradients behind the text, and
conventional karaoke highlighting.

### 3.2 Color

The reference is predominantly monochrome. Use a restrained palette:

-   **Primary fill:** white (`#FFFFFF`).
-   **Secondary fill:** soft white (`#EDEDED`) when a slight hierarchy
    distinction is needed.
-   **Outline:** white or soft white.
-   **Optional muted accent:** neutral grey, used sparingly.
-   **Canvas:** transparent; never paint a black rectangle behind the
    content.

Do not introduce colorful RGB accents by default. If future themes are
supported, monochrome should remain the default preset.

### 3.3 Typography

Typography is the central identity of this mode.

Use two complementary display styles:

**A. Condensed display** - Tall, narrow letterforms. - Heavy or bold
weight. - Often uppercase. - Used for short, emphatic words and dominant
lyric moments. - Tight but readable tracking.

**B. Neutral bold sans** - More conventional proportions. - Bold or
semibold. - Used for supporting words and longer phrases. - Can be
lowercase when the lyric treatment calls for it.

Recommended font characteristics (not mandatory font files): - Condensed
grotesk / display sans. - Heavy grotesk sans. - Clean geometric or
neo-grotesk sans for supporting text.

Possible font families to evaluate if installed or bundled with the
application: **Roboto Condensed**, **Barlow Condensed**, **Oswald**,
**Anton**, **Archivo**, and **Inter**. Check actual licensing and
distribution requirements before bundling fonts.

Do not rely on a single font for every word. The contrast between
condensed display lettering and a more neutral bold face is part of the
visual vocabulary.

### 3.4 Filled and outlined lettering

A defining feature is the alternation between:

-   **Solid words:** white fill, strong weight, immediate legibility.
-   **Outline words:** transparent fill with a visible white stroke.
-   **Mixed treatment:** solid and outlined words can coexist in the
    same composition.

Outline text must remain readable at the target overlay size. Use a
restrained stroke width; avoid an excessively thin hairline or a thick
cartoon-like border.

Implementation options: - CSS `-webkit-text-stroke` with transparent
text fill. - SVG text stroke when more precise control is needed.

Provide a fallback for browsers/WebView environments where the preferred
stroke rendering differs.

### 3.5 Case, scale, and hierarchy

-   Uppercase is a prominent treatment, especially for short emphatic
    words.
-   Lowercase phrases may be used as a contrast state.
-   Do not force every lyric into uppercase if it harms the intended
    phrase treatment.
-   Use substantial scale contrast: one word can dominate while nearby
    words remain smaller.
-   Keep a clear reading order even when the composition is asymmetric.
-   Avoid making every word equally large, bold, and bright.

------------------------------------------------------------------------

## 4. Composition and layout system

### 4.1 Variable composition

The reference does not use a permanently fixed subtitle baseline. The
lyric arrangement changes between lyric moments.

Support several art-directed layout families:

1.  **Single-word hero** --- one large word, isolated with generous
    transparent space.
2.  **Two-part contrast** --- two or three words with different sizes,
    weights, or fill treatments.
3.  **Stacked phrase** --- words arranged on two or three lines, with
    intentional size variation.
4.  **Offset cluster** --- words positioned asymmetrically, creating a
    compact editorial composition.
5.  **Wide phrase** --- a longer phrase arranged horizontally, with
    selected words emphasized.
6.  **Sparse pause** --- a brief, minimal composition or empty interval
    between lyric events.

These are layout families, not random templates. The renderer should
select or receive a deliberate layout for each lyric event.

### 4.2 Placement

-   Support center, upper-center, lower-center, left-biased, and
    right-biased compositions.
-   Keep all visible text within a configurable safe area.
-   Avoid placing text outside the capture window.
-   Keep enough space between words to prevent accidental collisions.
-   Allow intentional overlap only when explicitly specified by a
    composition.
-   Consider different canvas aspect ratios and user-defined overlay
    dimensions.
-   Do not assume that the overlay will always be 16:9.

### 4.3 Responsive behavior

The same composition should adapt to the actual overlay bounds.

-   Scale typography proportionally to the overlay's usable dimensions.
-   Reflow long phrases when necessary.
-   Preserve hierarchy when switching aspect ratio.
-   Clamp positions and sizes to prevent clipping.
-   Provide a minimum readable font size.
-   Avoid layouts that only work at the developer's screen resolution.

### 4.4 Safe area

Create an internal safe-area boundary, configurable by the user or
preset. Text and graphic accents should normally remain inside it. The
safe area is especially important because OBS users may resize, crop, or
transform the captured window.

------------------------------------------------------------------------

## 5. Motion design language

Motion is as important as typography. It should be expressive but
controlled.

### 5.1 Entrance behavior

Use a small set of purposeful entrance primitives:

  -----------------------------------------------------------------------
  Motion                  Visual behavior         Best use
  ----------------------- ----------------------- -----------------------
  Scale-in                Word grows from a       Emphatic word
                          smaller scale to its    
                          final size              

  Rise-in                 Word moves upward while Supporting phrase
                          becoming visible        

  Slide-in                Word enters from a      Sequential lyric
                          short horizontal offset 

  Fade-in                 Opacity increases       Quiet phrase
                          without strong movement 

  Blur-to-sharp           Word begins slightly    Emphasis / transition
                          blurred and resolves    

  Stagger                 Multiple words enter    Multi-word phrase
                          with small delays       

  Pop                     Short, decisive scale   Very short accent word
                          change                  
  -----------------------------------------------------------------------

Do not apply all effects to every lyric. Choose one primary entrance
behavior and, at most, one supporting property for a given word or
group.

### 5.2 Exit behavior

Possible exits:

-   Fade out.
-   Short upward or sideways drift.
-   Scale down while fading.
-   Blur while fading.
-   Fast directional exit for a strong transition.

Exits should not leave old words visible over new lyrics unless the
composition explicitly calls for a brief overlap.

### 5.3 Timing and easing

The reference feels snappy, not floaty. Use short, decisive motion for
most lyric changes.

Suggested starting ranges (tune by visual testing): - Small word
entrance: **120--220 ms**. - Emphatic word entrance: **160--280 ms**. -
Multi-word stagger interval: **35--90 ms**. - Exit: **100--200 ms**. -
Brief hold: determined by lyric timing, not a fixed animation timer.

Suggested easing: - Entrance: ease-out or a restrained cubic-bezier with
a quick finish. - Exit: ease-in. - Scale emphasis: subtle overshoot only
when appropriate. - Avoid spring/bounce motion as a default.

The values above are starting points, not hard-coded requirements.
Animation must remain readable and should not delay the lyric beyond its
actual timing.

### 5.4 Motion hierarchy

1.  The lyric's appearance and reading order come first.
2.  Movement should reinforce the lyric's emphasis.
3.  Decorative elements should move less prominently than the words.
4.  Avoid continuous idle motion when no lyric event requires it.
5.  Avoid excessive shake, rotation, elastic bounce, or random movement.

### 5.5 Word-level versus line-level timing

The reference visually emphasizes individual words. However, the current
lyric provider may only supply line-level timestamps.

The implementation must distinguish: - **Line-timed mode:** animate the
complete lyric line as one unit. - **Word-timed mode:** animate
individual words only when reliable word timestamps exist. - **Fallback
mode:** if word timing is unavailable, use a composed line-level
animation. Do not invent word timings or pretend that estimated timings
are synchronized.

If word-level timestamps are available, use them to sequence the word
entrances. If not, preserve visual quality with phrase-level
composition.

------------------------------------------------------------------------

## 6. Supporting graphic elements

The reference includes occasional sharp, burst-like graphic accents.
These can be recreated as original vector elements, without copying
platform branding or watermarks.

### 6.1 Suitable elements

-   Small starburst / asterisk shapes.
-   Sharp four-point or multi-point bursts.
-   Short lines and strokes.
-   Minimal circles or dots.
-   Small geometric marks used as punctuation.
-   Simple radial accents around a lyric moment.

### 6.2 Usage rules

-   Graphic accents are optional, not permanent decoration.
-   Use them to punctuate a transition or an emphatic lyric.
-   Keep them secondary to the words.
-   Use white or soft white by default.
-   Keep shapes crisp and lightweight.
-   Avoid placing decorative graphics behind every word.
-   Avoid excessive particles, visualizers, equalizer bars, or unrelated
    music-player motifs.

### 6.3 Originality

Create the accent shapes with CSS or SVG. Do not use TikTok logos,
account names, creator watermarks, or copied branding from the reference
video.

------------------------------------------------------------------------

## 7. Transparency and OBS requirements

This feature is specifically designed as a transparent overlay.

### 7.1 Alpha transparency

-   The Tauri overlay window must use the existing transparent-window
    configuration where supported.
-   The document root, `html`, `body`, and all full-window wrapper
    elements must have transparent backgrounds.
-   Do not add a background image, video, gradient, backdrop, or opaque
    panel.
-   Avoid a full-screen pseudo-element that paints a background.
-   Only text and intentionally visible SVG/CSS shapes should render.
-   Verify that no default browser/WebView background leaks into the
    captured window.

### 7.2 OBS capture

-   Preserve compatibility with Window Capture.
-   Keep the overlay window's dimensions and positioning controllable.
-   Ensure transparent pixels remain transparent in the captured output.
-   Test the overlay over both bright and dark OBS scenes.
-   Do not assume that black means transparent.
-   Do not use chroma-key green/black as a substitute for alpha
    transparency.

### 7.3 Layer separation

Recommended rendering layers:

1.  **Composition layer:** positions and groups lyric objects.
2.  **Typography layer:** solid and outlined words.
3.  **Accent layer:** optional SVG/CSS decorative elements.
4.  **Transition layer:** controls entrance and exit states.

All layers must remain transparent except for their actual glyphs and
vector shapes.

------------------------------------------------------------------------

## 8. User customization

Expose useful controls without overwhelming the user.

### Essential controls

-   Enable/disable Kinetic Mode.
-   Font family and weight.
-   Solid / outline / mixed text treatment.
-   Text scale.
-   Letter spacing.
-   Line spacing.
-   Horizontal and vertical position.
-   Maximum composition width.
-   Animation intensity.
-   Animation speed.
-   Accent graphics on/off.
-   Reset to default preset.

### Advanced controls

-   Entrance animation type.
-   Exit animation type.
-   Stagger interval.
-   Outline thickness.
-   Safe-area size.
-   Layout family or automatic layout selection.
-   Reduced-motion option.
-   Manual preview/test lyric.

Settings should have sensible defaults. Do not require users to
configure every animation parameter before the overlay looks good.

------------------------------------------------------------------------

## 9. Suggested default presets

### Preset A --- Editorial

-   Condensed bold display font.
-   Mostly uppercase.
-   Strong solid/outline contrast.
-   Asymmetric stacked composition.
-   Short scale-in or rise-in.
-   Very few graphic accents.

### Preset B --- Minimal

-   Neutral bold sans.
-   One or two lines.
-   Smaller scale contrast.
-   Fade or short rise entrance.
-   No decorative accents by default.

### Preset C --- Explosive

-   Very large condensed words.
-   Stronger scale and blur transitions.
-   Staggered multi-word entrances.
-   Occasional starburst accents.
-   Use sparingly; preserve readability.

Presets are starting points. Users should be able to customize them.

------------------------------------------------------------------------

## 10. Technical implementation guidance for the existing project

The current project uses Tauri with a TypeScript frontend and has a
separate lyrics overlay. Implement Kinetic Mode as an additional
rendering mode rather than replacing the existing overlay architecture.

### Recommended conceptual structure

``` text
Lyrics Overlay
├── Mode Controller
│   ├── Standard Mode
│   └── Kinetic Mode
│       ├── Composition Engine
│       ├── Typography Renderer
│       ├── Motion Controller
│       ├── Accent Renderer
│       └── Layout / Safe-Area Manager
└── Shared Lyrics Input
    ├── Current lyric text
    ├── Previous / next lyric state
    └── Timestamp metadata (when available)
```

### Implementation rules

1.  Inspect the current repository and overlay implementation before
    editing.
2.  Reuse the existing lyrics data flow and media detection. Do not
    create a second GSMTC listener.
3.  Keep Standard Mode behavior unchanged.
4.  Add Kinetic Mode behind a mode setting or renderer switch.
5.  Keep animation state separate from media-detection state.
6.  Use CSS transforms and opacity for common motion; avoid expensive
    layout changes on every animation frame.
7.  Prefer CSS animations or the Web Animations API for short
    transitions.
8.  Use SVG for crisp outline text or vector accents when CSS is
    insufficient.
9.  Respect reduced-motion settings.
10. Clean up timers, animation handles, and event listeners when lyric
    state changes or the overlay is destroyed.
11. Do not fabricate word timestamps.
12. Do not introduce a background video/image layer.
13. Do not make unrelated changes to the dashboard, Rust backend, or
    GSMTC functionality.
14. Preserve existing user settings and overlay controls.

### Performance considerations

-   Animate `transform` and `opacity` where possible.
-   Avoid repeated DOM reconstruction for every lyric update.
-   Avoid excessive blur filters on large text surfaces.
-   Limit simultaneous animated decorative objects.
-   Use stable lyric element identities to reduce flicker.
-   Avoid unnecessary polling loops.
-   Test on integrated graphics and at the actual overlay resolution.

------------------------------------------------------------------------

## 11. Acceptance criteria

The feature is not complete until all of the following are verified:

### Visual

-   [ ] The output has a genuinely transparent background.
-   [ ] No singer, stage, photo, or video footage appears.
-   [ ] Solid and outlined typography both render correctly.
-   [ ] Words can have different sizes and positions within one
    composition.
-   [ ] Layout can change between lyric events.
-   [ ] Graphic accents are optional and subordinate to the lyrics.
-   [ ] The result feels art-directed rather than randomly animated.

### Functional

-   [ ] Standard Mode still works exactly as before.
-   [ ] Kinetic Mode receives lyrics from the existing data flow.
-   [ ] Line-timed lyrics work without word timestamps.
-   [ ] Word-level animation is used only when word timestamps exist.
-   [ ] Long lyrics remain inside the safe area.
-   [ ] Resizing the overlay does not break the composition.
-   [ ] Settings can be changed without restarting media detection.

### OBS and performance

-   [ ] Window Capture shows the lyric and graphic elements.
-   [ ] Transparent areas reveal the OBS scene underneath.
-   [ ] No black or opaque rectangle appears.
-   [ ] The overlay remains responsive during lyric changes.
-   [ ] Animation does not cause noticeable stutter on the target
    laptop.
-   [ ] Reduced-motion behavior is respected.

------------------------------------------------------------------------

## 12. Explicit anti-goals

Do **not** implement the following:

-   A singer or music-video background.
-   A photo/video background selector for this mode.
-   A solid black canvas.
-   A conventional karaoke progress highlight as the main visual
    identity.
-   A permanently fixed subtitle strip.
-   A rounded rectangle or pill behind every lyric.
-   Random word positions on every update.
-   Constant spinning, shaking, bouncing, or particle effects.
-   Decorative graphics that obscure the words.
-   TikTok branding, watermark, or creator handle.
-   A replacement for the existing Standard Mode.

------------------------------------------------------------------------

## 13. Short art-direction brief

> Build a transparent, monochrome kinetic-typography lyric overlay.
> Treat every lyric phrase as a deliberately composed motion-graphics
> object. Use bold condensed display lettering, a secondary neutral
> sans, uppercase emphasis, and a controlled mixture of solid white and
> outlined words. Vary scale, alignment, and placement between lyric
> moments. Animate words with short, decisive scale, slide, rise, fade,
> blur-to-sharp, and stagger transitions. Add occasional original
> geometric bursts or small line accents, always subordinate to the
> lyrics. Keep the entire canvas alpha-transparent: no footage, no
> singer, no image, no video, no opaque panel, and no fake black
> background. Preserve the existing Standard Mode, lyric data flow,
> Tauri overlay behavior, and OBS Window Capture compatibility. The
> result must feel expressive, editorial, rhythmic, and intentionally
> art-directed---not like ordinary subtitles with effects applied.
