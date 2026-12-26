import { lookup } from 'node:dns'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_REDIRECTS = 3
const TIMEOUT_MS = 10_000

const globalIPv6 = new BlockList()
globalIPv6.addSubnet('2000::', 3, 'ipv6')

const reserved = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  reserved.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  reserved.addSubnet(network, prefix, 'ipv6')
}

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !reserved.check(address, 'ipv4')
  return (
    isIP(address) === 6 &&
    globalIPv6.check(address, 'ipv6') &&
    !reserved.check(address, 'ipv6')
  )
}

// Checked while connecting, so a name can't resolve to another address afterwards
const lookupPublic: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    const allowed = error
      ? []
      : addresses.filter(({ address }) => isPublicAddress(address))
    const [first] = allowed
    if (!first) {
      callback(error ?? new Error('Not a public address'), [])
    } else if (options.all) {
      callback(null, allowed)
    } else {
      callback(null, first.address, first.family)
    }
  })
}

function open(target: URL, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const host = target.hostname.replace(/^\[|\]$/g, '')
    if (
      !['http:', 'https:'].includes(target.protocol) ||
      target.port ||
      (isIP(host) && !isPublicAddress(host))
    ) {
      throw new Error('Not a public address')
    }
    const request = target.protocol === 'https:' ? httpsRequest : httpRequest
    request(
      target,
      {
        agent: false,
        headers: { accept: 'image/*', 'user-agent': 'qr-generator.dev' },
        lookup: lookupPublic,
        signal,
      },
      resolve
    )
      .on('error', reject)
      .end()
  })
}

export async function readUpTo(
  source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  limit: number
): Promise<Buffer | null> {
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of source) {
    length += chunk.byteLength
    if (length > limit) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function fetchPublicImage(url: string): Promise<Buffer | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let target = new URL(url)
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await open(target, signal)
    const { statusCode = 0, headers } = response
    if (statusCode >= 200 && statusCode < 300) {
      return readUpTo(response, MAX_IMAGE_BYTES)
    }
    response.destroy()
    if (statusCode < 300 || statusCode >= 400 || !headers.location) return null
    target = new URL(headers.location, target)
  }
  return null
}
