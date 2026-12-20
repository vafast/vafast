import { isIPv4 } from "node:net";

/** 信任代理配置类型 */
export type TrustProxyOption = boolean | string | string[];

/**
 * IP 解析优先级列表
 * 参考业界标准和各大云厂商
 */
const IP_HEADERS = [
  "x-forwarded-for",      // 标准代理头（优先级最高）
  "x-real-ip",            // Nginx
  "x-client-ip",          // Apache
  "cf-connecting-ip",     // Cloudflare
  "fastly-client-ip",     // Fastly
  "x-cluster-client-ip",  // GCP
  "true-client-ip",       // Akamai & Cloudflare
  "fly-client-ip",        // Fly.io
  "x-forwarded",          // RFC 7239
  "forwarded-for",        // RFC 7239
  "forwarded",            // RFC 7239
  "appengine-user-ip",    // GCP AppEngine
  "cf-pseudo-ipv4",       // Cloudflare IPv6 兼容
];

/**
 * 检查 IP 是否在 CIDR 范围内
 */
function isIpInCidr(ip: string, cidr: string): boolean {
  if (!cidr.includes("/")) return ip === cidr;
  const [network, prefix, extra] = cidr.split("/");
  if (extra !== undefined || !/^(?:[0-9]|[12][0-9]|3[0-2])$/.test(prefix)) return false;
  if (!isIPv4(ip) || !isIPv4(network)) return false;

  const bits = Number(prefix);
  if (bits === 0) return true;
  const shift = 32 - bits;
  return (ipv4Number(ip) >>> shift) === (ipv4Number(network) >>> shift);
}

function ipv4Number(value: string): number {
  return value.split(".").reduce((n, octet) => (n << 8) | Number(octet), 0);
}

/**
 * 检查是否应该信任代理
 */
function shouldTrustProxy(
  socketIp: string | undefined,
  trustProxy: TrustProxyOption,
): boolean {
  if (trustProxy === true) return true;
  if (trustProxy === false || !trustProxy) return false;
  if (!socketIp) return false;

  const trustedList = Array.isArray(trustProxy) ? trustProxy : [trustProxy];
  return trustedList.some((trusted) => isIpInCidr(socketIp, trusted));
}

/**
 * 从请求头解析客户端 IP
 */
export function parseClientIp(
  socketIp: string,
  headers: Record<string, string | string[] | undefined> | Headers,
  trustProxy: TrustProxyOption,
): { ip: string; ips: string[] } {

  // 如果不信任代理，直接返回 socket IP
  if (!shouldTrustProxy(socketIp, trustProxy)) {
    return { ip: socketIp, ips: [socketIp] };
  }

  // 尝试从各种头中获取 IP
  for (const header of IP_HEADERS) {
    const value = headers instanceof Headers ? headers.get(header) : headers[header];
    if (value) {
      const headerValue = Array.isArray(value) ? value[0] : value;
      // X-Forwarded-For 可能包含多个 IP，逗号分隔
      if (header === "x-forwarded-for") {
        const ips = headerValue.split(",").map((ip) => ip.trim()).filter(Boolean);
        if (ips.length > 0) {
          return { ip: ips[0], ips };
        }
      } else {
        return { ip: headerValue.trim(), ips: [headerValue.trim()] };
      }
    }
  }

  // 回退到 socket IP
  return { ip: socketIp, ips: [socketIp] };
}
