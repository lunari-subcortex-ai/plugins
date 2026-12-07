import { describe, it, expect } from 'vitest'
import { resolveBrain, describeCandidate, type CarriableBrain } from '../src/body/resolve-brain'

/**
 * A name is accepted only when exactly one brain answers to it.
 *
 * Names are for people and are not unique; refs are. The first version of `use` took the first brain
 * that matched, so a tab could be bound to whichever of two Brians the account's list put first, and
 * `use B` could bind Brian or Bob the same way, with nothing said either time. These cases pin the
 * rule that replaced it.
 */

const brian: CarriableBrain = { ref: 'proj-1:agent:brian', name: 'Brian', projectName: 'Engineering Testing' }
const jill: CarriableBrain = { ref: 'proj-1:agent:jill', name: 'Jill', projectName: 'Engineering Testing' }
const otherBrian: CarriableBrain = { ref: 'proj-2:agent:brian2', name: 'Brian', projectName: 'Field Ops' }
const brianna: CarriableBrain = { ref: 'proj-1:agent:brianna', name: 'Brianna', projectName: 'Engineering Testing' }
const bob: CarriableBrain = { ref: 'proj-1:agent:bob', name: 'Bob', projectName: 'Engineering Testing' }

describe('which brain a name means', () => {
  it('binds the one brain a unique name names, whatever the case', () => {
    expect(resolveBrain([brian, jill], 'brian')).toEqual({ kind: 'one', brain: brian })
    expect(resolveBrain([brian, jill], 'JILL')).toEqual({ kind: 'one', brain: jill })
  })

  it('asks rather than guesses when two brains share a name', () => {
    const resolution = resolveBrain([brian, jill, otherBrian], 'Brian')
    expect(resolution.kind).toBe('ambiguous')
    expect(resolution.kind === 'ambiguous' && resolution.candidates).toEqual([brian, otherBrian])
  })

  it('binds by ref when a name is shared, since a ref names exactly one', () => {
    expect(resolveBrain([brian, otherBrian], 'proj-2:agent:brian2')).toEqual({ kind: 'one', brain: otherBrian })
  })

  it('asks rather than guesses when the start of a name matches several', () => {
    const resolution = resolveBrain([brian, bob, jill], 'B')
    expect(resolution.kind).toBe('ambiguous')
    expect(resolution.kind === 'ambiguous' && resolution.candidates.map(c => c.name)).toEqual(['Brian', 'Bob'])
  })

  it('lets a whole name settle it even when a longer name starts the same way', () => {
    expect(resolveBrain([brian, brianna], 'Brian')).toEqual({ kind: 'one', brain: brian })
  })

  it('does not let a later step turn an ambiguous name into a confident one', () => {
    // Two whole-name Brians and a Brianna: the whole-name step finds two and stops there, rather than
    // falling through to a prefix step that would also find three.
    expect(resolveBrain([brian, otherBrian, brianna], 'Brian').kind).toBe('ambiguous')
  })

  it('accepts the start of a name when only one brain starts that way', () => {
    expect(resolveBrain([brian, jill], 'Ji')).toEqual({ kind: 'one', brain: jill })
  })

  it('finds none for a name no brain has, or for nothing at all', () => {
    expect(resolveBrain([brian, jill], 'Zed')).toEqual({ kind: 'none' })
    expect(resolveBrain([brian, jill], '   ')).toEqual({ kind: 'none' })
  })

  it('tells two candidates apart by project and gives the ref to type', () => {
    expect(describeCandidate(otherBrian)).toBe('Brian (Field Ops): proj-2:agent:brian2')
  })
})
