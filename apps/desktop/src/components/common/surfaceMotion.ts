// Vue retains leaving DOM for the animation. Retire its focus and hit targets immediately.
export function retireSurface(element: Element) {
  element.setAttribute("inert", "");
}
