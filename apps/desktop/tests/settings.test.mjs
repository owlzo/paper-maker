import assert from 'node:assert/strict'
import test from 'node:test'
import { connectionError, defaults, messagesFor, mineruConnectionError, mineruTokenError, preferenceKey, preferencesFrom, readPreferences, validBase } from '../src/preferences.ts'

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) }
}

test('preferences preserve earlier preview controls and ignore damaged or unknown values', () => {
  const old = memory({ 'paper-maker.preview.mode':'pdf', 'paper-maker.preview.visible':'off', 'paper-maker.preview.sync':'off' })
  assert.deepEqual(readPreferences(old), { ...defaults, preview:false, follow:false, pdfPreview:true })
  old.setItem(preferenceKey, JSON.stringify({ translation:'法语', template:'ieee', limit:999999, history:'true', key:'never-store' }))
  assert.deepEqual(readPreferences(old), { ...defaults, translation:'法语', template:'ieee' })
  old.setItem(preferenceKey, '{')
  assert.deepEqual(readPreferences(old), defaults)
  assert.deepEqual(readPreferences({ getItem(){ throw new Error('denied') } }), defaults)
  assert.deepEqual(preferencesFrom(null), defaults)
})

test('connection accepts compatible HTTPS and loopback bases and excludes inline credentials and arguments', () => {
  for (const base of ['https://api.example/v1/', 'http://localhost:11434/v1', 'http://127.0.0.1', 'http://[::1]/v2/chat/completions']) {
    assert.equal(validBase(base), true, base)
    assert.equal(connectionError(base, 'local'), '')
  }
  for (const base of ['', 'localhost:1234', 'file:///test', 'http://remote.example', 'http://localhost.example',
    'https://user:pass@example.org', 'https://user@example.org', 'https://example.org/v1?key=secret',
    'https://example.org/v1#fragment', 'https://example.org/?', 'https://host\\bad', 'https://example.org/a b']) {
    assert.equal(validBase(base), false, base)
    assert.equal(preferencesFrom({ ...defaults, base, auth:'system', model:'test' }).base, '')
  }
  assert.match(connectionError('https://example.org', ''), /模型/)
  assert.equal(preferencesFrom({ base:'https://example.org', model:'model', auth:'unknown' }).model, '')
})

test('translation, response language, excerpt limit and conversation history are independent', () => {
  const history = [{ role:'user', content:'earlier question' }, { role:'assistant', content:'earlier reply' }]
  const source = 'A'.repeat(3010)
  const custom = { ...defaults, reply:'英语', translation:'德语', limit:3000 }
  const translated = messagesFor(custom, source, undefined, history)
  assert.equal(translated.length, 2)
  assert.match(translated[0].content, /德语/)
  assert.equal(translated[1].content, source.slice(0,3000))
  const asked = messagesFor(custom, source, 'why?', history)
  assert.match(asked[0].content, /英语/)
  assert.deepEqual(asked.slice(2,-1), history)
  assert.equal(asked[1].content, '文献片段\n' + source.slice(0,3000))
  assert.deepEqual(messagesFor({...custom, history:false}, source, 'why?', history), [asked[0], asked[1], asked.at(-1)])
})

async function session(storage, invoke) {
  globalThis.isTauri = true
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:storage })
  globalThis.window = { localStorage:storage, __TAURI_INTERNALS__: { invoke } }
  return import('../src/settings.ts?mock=' + (++fixture))
}
let fixture = 0
const model = { ...defaults, base:'https://ai.example/v1', model:'test-model', auth:'session' }

test('a temporary key stays in memory, cannot follow another base and is required again on restart', async () => {
  const storage = memory()
  const settings = await session(storage, () => assert.fail('no system or network call expected'))
  await settings.savePreferences({ ...model, key:'fixture-only' }, 'fixture-only')
  assert.equal(settings.activeModel.value.key,'fixture-only')
  assert.equal(settings.chatOptions({ ...model, base:'https://another.example/v1' }),null)
  const changed = { ...model, follow:false }
  const revision = settings.modelRevision.value
  settings.previewSetting('follow').value = false
  assert.deepEqual(JSON.parse(storage.getItem(preferenceKey)), changed)
  assert.equal(settings.modelRevision.value,revision)
  assert.equal(settings.activeModel.value.key,'fixture-only')
  const reopened = await session(storage, () => assert.fail('must not read credentials on startup'))
  assert.deepEqual(reopened.preferences.value, changed)
  assert.equal(reopened.activeModel.value,null)
  assert.equal(reopened.chatOptions(changed,'replacement').key, 'replacement')
})

test('system credential opt-in, retry, reuse, removal and rollback never persist the key in app settings', async () => {
  const storage = memory()
  const calls = []
  let deny = true
  const settings = await session(storage, (cmd, args) => {
    calls.push({cmd,...args})
    if (deny) throw '凭据更新失败'
  })
  await settings.savePreferences(model,'fixture-only')
  const remembered = { ...model, auth:'system' }
  await assert.rejects(settings.savePreferences(remembered,''),/凭据更新失败/)
  assert.deepEqual(JSON.parse(storage.getItem(preferenceKey)),model)
  assert.equal(settings.activeModel.value.key,'fixture-only')
  deny = false
  await settings.savePreferences(remembered,'')
  assert.deepEqual(calls.at(-1),{cmd:'save_model_key',base:model.base,key:'fixture-only'})
  assert.deepEqual(JSON.parse(storage.getItem(preferenceKey)),remembered)
  assert.equal(settings.activeModel.value.useStoredKey,true)
  assert.equal(settings.activeModel.value.key,'')
  assert.equal(settings.chatOptions(remembered,'replacement').useStoredKey,false)
  await settings.savePreferences({ ...remembered, markRead:false },'')
  assert.equal(calls.length,2)
  await assert.rejects(settings.savePreferences({ ...remembered, base:'https://other.example' },''),/重新填写/)
  await settings.savePreferences(defaults,'')
  assert.deepEqual(calls.at(-1),{cmd:'save_model_key',base:model.base,key:null})
  assert.equal(settings.activeModel.value,null)
  assert.deepEqual(JSON.parse(storage.getItem(preferenceKey)),defaults)
})

test('no credential commands run if preference storage fails', async () => {
  const storage = memory()
  storage.setItem = () => { throw new Error('quota') }
  const settings = await session(storage, () => assert.fail('must not update a credential after a storage error'))
  await assert.rejects(settings.savePreferences({...model,auth:'system'}, 'fixture-only'), /存储空间/)
  assert.deepEqual(settings.preferences.value,defaults)
  assert.equal(settings.activeModel.value,null)
})

test('MinerU flags copied key pairs, masked tokens and URLs before sending or saving', () => {
  for (const raw of [
    'Access Key: fixture', 'Secret Key: fixture', 'Access Key ID：fixture',
    'access_key_id=fixture', 'Secret Access Key: fixture', 'AK: fixture\nSK: another',
    '{"accessKey":"fixture","secretKey":"another"}',
  ]) {
    const message = mineruTokenError('cloud', raw)
    assert.match(message, /AK\/SK/)
    assert.ok(!message.includes('fixture'))
    assert.equal(mineruTokenError('local', raw), '')
  }
  assert.match(mineruTokenError('cloud','abc••••def'), /截断/)
  assert.match(mineruTokenError('cloud','https://mineru.net/apiManage/docs'), /地址/)
  for (const value of ['', 'opaqueToken', 'sk-test_only', 'Bearer abc.def.ghi', 'Authorization: Bearer example']) {
    assert.equal(mineruTokenError('cloud', value), '')
  }
})

test('MinerU cloud and local preferences validate endpoints and isolate credentials', async () => {
  assert.equal(mineruConnectionError('cloud', 'https://mineru.net'), '')
  assert.equal(mineruConnectionError('local', 'http://127.0.0.1:8000'), '')
  assert.notEqual(mineruConnectionError('cloud', 'http://remote.example'), '')
  assert.equal(preferencesFrom({
    mineruProvider: 'local', mineruBase: 'http://127.0.0.1:8000', mineruAuth: 'none',
    mineruLanguage: 'ch', mineruFormula: false, mineruTable: true, mineruOcr: true, bilingualLayout: 'stack',
  }).mineruOcr, true)
  assert.equal(preferencesFrom({ mineruLanguage: 'invalid' }).mineruLanguage, 'auto')

  const storage = memory()
  const calls = []
  const settings = await session(storage, (cmd, args) => { calls.push({ cmd, ...args }) })
  const cloudPrefs = { ...defaults, mineruProvider: 'cloud', mineruBase: 'https://mineru.net', mineruModel: 'vlm', mineruAuth: 'system' }
  await settings.savePreferences(cloudPrefs, '', 'mineru-secret-token')
  assert.deepEqual(calls.at(-1), { cmd: 'save_mineru_key', base: 'https://mineru.net', provider: 'cloud', key: 'mineru-secret-token' })
  assert.equal(settings.activeMinerU.value?.useStoredKey, true)
  assert.equal(settings.activeMinerU.value?.key, '')
  assert.equal(JSON.parse(storage.getItem(preferenceKey)).mineruKey, undefined)
})
