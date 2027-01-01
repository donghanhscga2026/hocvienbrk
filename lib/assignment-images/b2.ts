import { createHash, createHmac } from 'node:crypto'

/**
 * Backblaze B2 qua giao diện tương thích S3, tự ký AWS Signature Version 4
 * bằng fetch — repo chưa có AWS SDK và tính năng này chỉ cần PUT/DELETE một
 * file cùng link xem có hạn, không đáng thêm thư viện mới.
 *
 * Kho (bucket) để chế độ riêng tư: không bao giờ trả link gốc của kho ra
 * ngoài, chỉ cấp link GET đã ký hết hạn sau khi kiểm tra quyền xem.
 */

export interface B2Config {
    keyId: string
    applicationKey: string
    bucket: string
    endpoint: string
    region: string
}

const EMPTY_PAYLOAD_HASH = createHash('sha256').update('').digest('hex')

function sha256Hex(data: string | Buffer): string {
    return createHash('sha256').update(data).digest('hex')
}

function hmac(key: Buffer | string, data: string): Buffer {
    return createHmac('sha256', key).update(data).digest()
}

function signingKey(secret: string, dateStamp: string, region: string): Buffer {
    const kDate = hmac(`AWS4${secret}`, dateStamp)
    const kRegion = hmac(kDate, region)
    const kService = hmac(kRegion, 's3')
    return hmac(kService, 'aws4_request')
}

/** Mã hóa từng đoạn của khóa theo chuẩn SigV4 (giữ nguyên dấu / ngăn cách). */
export function encodeObjectKey(key: string): string {
    return key
        .split('/')
        .map(segment =>
            encodeURIComponent(segment).replace(
                /[!'()*]/g,
                char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
            ),
        )
        .join('/')
}

function amzDateParts(date: Date): { amzDate: string; dateStamp: string } {
    const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
    return { amzDate, dateStamp: amzDate.slice(0, 8) }
}

interface SignedRequest {
    url: string
    headers: Record<string, string>
}

/** Ký một yêu cầu GET/HEAD/PUT/DELETE gửi kèm header Authorization. */
export function signB2Request(params: {
    config: B2Config
    method: 'GET' | 'HEAD' | 'PUT' | 'DELETE'
    key: string
    query?: Record<string, string>
    payloadHash: string
    contentType?: string
    now?: Date
}): SignedRequest {
    const { config, method, key, payloadHash, contentType } = params
    const endpoint = new URL(config.endpoint)
    const { amzDate, dateStamp } = amzDateParts(params.now ?? new Date())
    const canonicalUri = key
        ? `/${config.bucket}/${encodeObjectKey(key)}`
        : `/${config.bucket}`
    const canonicalQuery = params.query
        ? Object.entries(params.query)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
              .join('&')
        : ''

    const headers: Record<string, string> = {
        host: endpoint.host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
    }
    if (contentType) headers['content-type'] = contentType

    const signedHeaderNames = Object.keys(headers).sort()
    const canonicalHeaders = signedHeaderNames
        .map(name => `${name}:${headers[name].trim()}\n`)
        .join('')
    const signedHeaders = signedHeaderNames.join(';')
    const canonicalRequest = [
        method,
        canonicalUri,
        canonicalQuery,
        canonicalHeaders,
        signedHeaders,
        payloadHash,
    ].join('\n')

    const scope = `${dateStamp}/${config.region}/s3/aws4_request`
    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        scope,
        sha256Hex(canonicalRequest),
    ].join('\n')
    const signature = createHmac('sha256', signingKey(config.applicationKey, dateStamp, config.region))
        .update(stringToSign)
        .digest('hex')

    return {
        url: `${endpoint.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`,
        headers: {
            ...headers,
            authorization:
                `AWS4-HMAC-SHA256 Credential=${config.keyId}/${scope}, ` +
                `SignedHeaders=${signedHeaders}, Signature=${signature}`,
        },
    }
}

/** Link GET đã ký, hết hạn sau expiresSeconds — chỉ cấp sau khi kiểm tra quyền. */
export function presignB2GetUrl(params: {
    config: B2Config
    key: string
    expiresSeconds?: number
    now?: Date
}): string {
    const { config, key } = params
    const endpoint = new URL(config.endpoint)
    const { amzDate, dateStamp } = amzDateParts(params.now ?? new Date())
    const canonicalUri = `/${config.bucket}/${encodeObjectKey(key)}`
    const scope = `${dateStamp}/${config.region}/s3/aws4_request`

    const query = new URLSearchParams({
        'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
        'X-Amz-Credential': `${config.keyId}/${scope}`,
        'X-Amz-Date': amzDate,
        'X-Amz-Expires': String(params.expiresSeconds ?? 3600),
        'X-Amz-SignedHeaders': 'host',
    })
    const canonicalQuery = [...query.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
        .join('&')

    const canonicalRequest = [
        'GET',
        canonicalUri,
        canonicalQuery,
        `host:${endpoint.host}\n`,
        'host',
        'UNSIGNED-PAYLOAD',
    ].join('\n')
    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        scope,
        sha256Hex(canonicalRequest),
    ].join('\n')
    const signature = createHmac('sha256', signingKey(config.applicationKey, dateStamp, config.region))
        .update(stringToSign)
        .digest('hex')

    return `${endpoint.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`
}

export async function putB2Object(params: {
    config: B2Config
    key: string
    body: Buffer
    contentType: string
}): Promise<void> {
    const signed = signB2Request({
        config: params.config,
        method: 'PUT',
        key: params.key,
        payloadHash: sha256Hex(params.body),
        contentType: params.contentType,
    })
    const response = await fetch(signed.url, {
        method: 'PUT',
        headers: signed.headers,
        body: new Uint8Array(params.body),
    })
    if (!response.ok) {
        throw new Error(`Không tải được ảnh lên kho lưu trữ (mã ${response.status}).`)
    }
}

export async function deleteB2Object(params: {
    config: B2Config
    key: string
}): Promise<void> {
    const signed = signB2Request({
        config: params.config,
        method: 'DELETE',
        key: params.key,
        payloadHash: EMPTY_PAYLOAD_HASH,
    })
    const response = await fetch(signed.url, {
        method: 'DELETE',
        headers: signed.headers,
    })
    // 404 coi như đã xóa — mục tiêu là file không còn trong kho.
    if (!response.ok && response.status !== 404) {
        throw new Error(`Không xóa được ảnh khỏi kho lưu trữ (mã ${response.status}).`)
    }
}
