#!/usr/bin/env bun
import { parseArgs } from 'node:util'
import { findFailure, requestOf } from './replay.ts'

const USAGE = `Sends a failed request again, to an app on this machine.

  docker logs api 2>&1 | bunx elysia-armor replay <request id> [options]

  --url <url>              default http://localhost:3000
  --header 'name: value'   repeat for more, e.g. the cookie of a signed-in user
  --param name=value       use a record that exists here

Exits with 0 when it fails again, 1 when it does not, 2 when it could not try.`

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/

function quit(message: string): never {
  console.error(message)
  process.exit(2)
}

function split(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator)
  if (at < 1) quit(`expected name${separator}value, got ${text}`)
  return [text.slice(0, at).trim(), text.slice(at + 1).trim()]
}

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        url: { type: 'string', default: 'http://localhost:3000' },
        header: { type: 'string', multiple: true, default: [] },
        param: { type: 'string', multiple: true, default: [] },
      },
    })
  } catch (error) {
    return quit(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`)
  }
}

const { values, positionals } = readArguments()
if (values.help) {
  console.log(USAGE)
  process.exit(0)
}
const [command, requestId] = positionals
if (command !== 'replay' || !requestId) quit(USAGE)
if (process.stdin.isTTY) quit(`${USAGE}\n\nPipe the log in.`)

const target = URL.parse(values.url) ?? quit(`not a url: ${values.url}`)
if (!LOCAL.test(target.hostname))
  quit(
    `replay repeats writes and deletes, so it only goes to this machine, not to ${target.hostname}`,
  )

const failure = findFailure(await Bun.stdin.text(), requestId)
if (!failure) quit(`no failure with the id ${requestId} in the log`)
if (failure.bodyOmitted)
  quit(`the body was too large to record (${failure.bodyOmitted} characters)`)

const { method, path, body } = requestOf(
  failure,
  Object.fromEntries(values.param.map((text) => split(text, '='))),
)
const headers = new Headers(values.header.map((text) => split(text, ':')))
if (body !== undefined) headers.set('content-type', 'application/json')

const response = await fetch(target.origin + path, {
  method,
  headers,
  ...(body !== undefined && { body }),
  redirect: 'manual',
}).catch((error: unknown) => quit(`could not reach ${target.origin}: ${String(error)}`))
const again = response.status >= 500
console.log(`${method} ${path}${body === undefined ? '' : `\n${body}`}`)
if (failure.error) console.log(`\nthen: ${failure.error.name}: ${failure.error.message}`)
for (let cause = failure.error?.cause; cause; cause = cause.cause)
  console.log(`  by: ${cause.name}: ${cause.message}`)
console.log(`now:  ${response.status} ${await response.text()}`)
console.log(again ? '\nit fails again' : '\nit does not fail here')
process.exit(again ? 0 : 1)
