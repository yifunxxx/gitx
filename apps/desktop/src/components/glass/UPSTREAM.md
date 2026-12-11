# Liquid glass source integration

The `upstream/` directory contains source adapted from
[TuDouPn/LiquidGlass-Vue](https://github.com/TuDouPn/LiquidGlass-Vue), pinned to
commit `8962bd02976f379ef39422eaa23a9e986e55f575`:

- `GlassLayer.vue`: optical surface, pointer hover/press and spring deformation.
- `engine.ts`: shared WebGL2 renderer, shaders, pointer light and pull physics.
- `dom-snapshot.ts`: local DOM background sampling with Canvas2D.
- `layer.ts`: material options, motion constants and supporting styles.

No upstream npm package, demo assets, routing, fonts or icon package is installed.
Vue is already a GitX dependency. The renderer is loaded only when the applied
theme is Liquid Glass and transparency is allowed. It samples content inside the
application; it does not capture the desktop behind the native window.

## Integration and local changes

`theme.ts` observes the applied root appearance, including settings previews,
cancellation and system theme changes. `GlassMaterial.vue` adds the visual layer
inside existing semantic controls, menus and dialogs. It supplies explicit light
and dark tint colors, retains primary/destructive button colors, disables
continuous background capture, and limits spring/pull effects to controls and
tabs. Neighbouring buttons can merge only within the same dialog, menu, toolbar,
tab bar or parent container; overlap with a covered control cannot transfer its
shape or color across those surfaces. GitX's `liquid-glass.css`
supplies theme tokens, backgrounds and fallback.

Title-bar `.glass-icon` controls reveal their individual material only on hover,
keyboard focus, press or an expanded menu. The CSS fallback follows the same rule;
labels, disabled state, click handling and the enclosing toolbar remain intact.

Local changes to the copied core:

- Register and remove host markers without requiring upstream wrapper components.
- Observe GitX's active tab and corner settings.
- Remove unused imports and keep lazy component loading shared across surfaces.
- Dispose the shared engine after the last surface is removed: animation frames,
  global listeners, observers, textures, framebuffer, shaders, buffer and context.
  Same-tick replacement keeps the engine alive. Failed initialization and context
  loss release resources and leave CSS fallback visible.
- Clear host transforms and canvas storage on unmount.
- Keep the oversized optical canvas inside a clipped, size-contained paint frame.
  Pin that frame to the host's visible scrollport; it never enlarges content scroll
  ranges. Re-clamp against real content when content or viewport size changes.
  The semantic host remains the pointer/keyboard target and CSS supplies the outer
  shadow, which does not contribute to scrollable overflow.
- Poll shader completion asynchronously when `KHR_parallel_shader_compile` is
  available; show CSS glass while preparing. Cancelled mounts release the pending
  acquisition, and a ten-second timeout retains fallback on a stalled compiler.

Hover growth, pointer highlights, press deformation and elastic return use the
upstream core. Menus use GitX's existing positioning/focus handling and a fade-in;
tabs retain their existing selection behavior. The upstream `popup.ts` trigger-to-
menu morph and `GlassTravelLens.vue` traveling tab lens are not included.

Keep any future upstream update pinned and review these adaptations. Run the
glass lifetime/theme tests, production build, and native visual checks after an
update; see `docs/qa-liquid-glass-migration-2026-12-11.md` for validation scope.

## Licenses

Both MIT notices are retained and shipped as frontend assets:

- [LiquidGlass-Vue contributors](../../../public/licenses/liquidglass/LICENSE)
- [Original Liquid Glass UI / Bilal Abdullah Gürşen](../../../public/licenses/liquidglass/LICENSE.upstream)

Preserve both notices when redistributing or updating these files.
