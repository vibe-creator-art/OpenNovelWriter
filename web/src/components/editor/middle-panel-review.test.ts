import assert from 'node:assert/strict'
import { test } from 'node:test'

import { countManuscriptActs } from './middle-panel-review'

test('the manuscript size counts every act of the novel, those without a chapter yet too', () => {
    const chapters = [{ actNumber: 1 }, { actNumber: 1 }, { actNumber: 2 }]
    assert.equal(countManuscriptActs([{ number: 1 }, { number: 2 }, { number: 3 }], chapters), 3)
    // An act its chapters are in counts without a stored row of its own.
    assert.equal(countManuscriptActs([{ number: 1 }], chapters), 2)
    assert.equal(countManuscriptActs([{ number: 4 }], []), 1)
    assert.equal(countManuscriptActs([], []), 0)
})
