import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTypesetter } from '../src/typesetting.ts'

test('preview and export can share a render and the most recent PDF', async () => {
  let calls = 0
  const render = createTypesetter(async () => new Uint8Array([++calls]))
  const preview = render('one')
  const save = render('one')
  const pdf = await preview
  assert.equal(await save, pdf)
  assert.equal(await render('one'), pdf)
  assert.equal(calls, 1)
})

test('a failed preview can be recompiled without evicting a newer proof', async () => {
  let calls = 0
  const render = createTypesetter(async () => new Uint8Array([++calls]))
  const bad = await render('draft')
  render.discard(bad)
  const replacement = await render('draft')
  assert.notEqual(replacement, bad)
  render.discard(bad)
  assert.equal(await render('draft'), replacement)
  assert.equal(calls, 2)
})

test('queue skips stale edits while another paper is compiling and recovers from errors', async () => {
  const calls = []
  const first = Promise.withResolvers()
  const render = createTypesetter(async source => {
    calls.push(source)
    if (source === 'first') return first.promise
    return new Uint8Array([42])
  })
  let obsolete = false
  const job = render('first')
  const stale = render('typing', () => !obsolete)
  obsolete = true
  const wanted = render('finished')
  assert.deepEqual(calls, ['first'])
  first.reject(new Error('offline'))
  await assert.rejects(job, /offline/)
  assert.equal(await stale, undefined)
  assert.deepEqual(await wanted, new Uint8Array([42]))
  assert.deepEqual(calls, ['first', 'finished'])
})
