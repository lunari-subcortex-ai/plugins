/**
 * Which brain a person means when they name one, among the brains their account can carry.
 *
 * A brain's name is for people and is not unique: one account can hold two brains called Brian, in
 * two projects or in one. Its `ref` (`<project id>:<agent id>`) is unique. So a name is accepted only
 * when exactly one brain answers to it, and two or more is a question for the person, never a guess.
 * The first version took the first brain that matched, which bound a tab to whichever Brian the list
 * happened to put first, and its prefix step let `use B` bind Brian or Bob the same way, with nothing
 * said either time.
 *
 * The order is strict: a ref first, then a whole name, then the start of a name. A step that finds one
 * brain settles it, so `Brian` binds the one Brian even when a Brianna exists; a step that finds several
 * stops at that step, so a later step never turns an ambiguous name into a confident one.
 */

export interface CarriableBrain {
  readonly ref: string
  readonly name: string
  readonly projectName?: string
}

export type BrainResolution =
  | { readonly kind: 'one'; readonly brain: CarriableBrain }
  | { readonly kind: 'ambiguous'; readonly candidates: readonly CarriableBrain[] }
  | { readonly kind: 'none' }

export function resolveBrain(brains: readonly CarriableBrain[], asked: string): BrainResolution {
  const byRef = brains.find(brain => brain.ref === asked)
  if (byRef) return { kind: 'one', brain: byRef }

  const wanted = asked.trim().toLowerCase()
  if (wanted === '') return { kind: 'none' }
  const steps: ReadonlyArray<(brain: CarriableBrain) => boolean> = [
    brain => brain.name.toLowerCase() === wanted,
    brain => brain.name.toLowerCase().startsWith(wanted),
  ]
  for (const matches of steps) {
    const found = brains.filter(matches)
    if (found.length === 1) return { kind: 'one', brain: found[0] }
    if (found.length > 1) return { kind: 'ambiguous', candidates: found }
  }
  return { kind: 'none' }
}

/** How a candidate reads in the question put to the person: enough to tell two Brians apart, and the ref to type. */
export function describeCandidate(brain: CarriableBrain): string {
  return `${brain.name}${brain.projectName ? ` (${brain.projectName})` : ''}: ${brain.ref}`
}
