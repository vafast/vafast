// tests/unit/parsers-optimized.test.ts
/**
 * 请求解析器优化测试
 */

import { describe, it, expect } from "vitest";
import {
  parseQuery,
  parseQueryFast,
  parseHeaders,
  getHeader,
  parseCookies,
  parseCookiesFast,
  getCookie,
} from "../../src/utils/parsers";

describe("请求解析器优化测试", () => {
  describe("parseQuery 功能测试", () => {
    it("应该正确解析简单查询字符串", () => {
      const req = new Request("http://localhost/test?name=john&age=30");
      const query = parseQuery(req);
      expect(query.name).toBe("john");
      expect(query.age).toBe("30");
    });

    it("应该处理空查询字符串", () => {
      const req = new Request("http://localhost/test");
      const query = parseQuery(req);
      expect(Object.keys(query).length).toBe(0);
    });

    it("应该处理带 hash 的 URL", () => {
      const req = new Request("http://localhost/test?name=john#section");
      const query = parseQuery(req);
      expect(query.name).toBe("john");
    });

    it("应该支持嵌套查询参数（qs 功能）", () => {
      const req = new Request(
        "http://localhost/test?user[name]=john&user[age]=30",
      );
      const query = parseQuery(req);
      expect(query.user).toEqual({ name: "john", age: "30" });
    });
  });

  describe("parseQueryFast 功能测试", () => {
    it("应该正确解析简单查询字符串", () => {
      const req = new Request("http://localhost/test?name=john&age=30");
      const query = parseQueryFast(req);
      expect(query.name).toBe("john");
      expect(query.age).toBe("30");
    });

    it("应该处理 URL 编码", () => {
      const req = new Request(
        "http://localhost/test?name=%E5%BC%A0%E4%B8%89&city=%E5%8C%97%E4%BA%AC",
      );
      const query = parseQueryFast(req);
      expect(query.name).toBe("张三");
      expect(query.city).toBe("北京");
    });

    it("应该处理空值", () => {
      const req = new Request("http://localhost/test?empty&name=john");
      const query = parseQueryFast(req);
      expect(query.empty).toBe("");
      expect(query.name).toBe("john");
    });
  });

  describe("parseHeaders 功能测试", () => {
    it("应该正确解析请求头", () => {
      const req = new Request("http://localhost/test", {
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer token123",
        },
      });
      const headers = parseHeaders(req);
      expect(headers["content-type"]).toBe("application/json");
      expect(headers["authorization"]).toBe("Bearer token123");
    });
  });

  describe("getHeader 功能测试", () => {
    it("应该获取单个请求头", () => {
      const req = new Request("http://localhost/test", {
        headers: {
          "Content-Type": "application/json",
          "X-Custom": "value",
        },
      });
      expect(getHeader(req, "Content-Type")).toBe("application/json");
      expect(getHeader(req, "X-Custom")).toBe("value");
      expect(getHeader(req, "Not-Exist")).toBeNull();
    });
  });

  describe("parseCookies 功能测试", () => {
    it("应该正确解析 Cookie", () => {
      const req = new Request("http://localhost/test", {
        headers: {
          Cookie: "session=abc123; user=john",
        },
      });
      const cookies = parseCookies(req);
      expect(cookies.session).toBe("abc123");
      expect(cookies.user).toBe("john");
    });

    it("应该处理空 Cookie", () => {
      const req = new Request("http://localhost/test");
      const cookies = parseCookies(req);
      expect(Object.keys(cookies).length).toBe(0);
    });
  });

  describe("parseCookiesFast 功能测试", () => {
    it("应该正确解析简单 Cookie", () => {
      const req = new Request("http://localhost/test", {
        headers: {
          Cookie: "session=abc123; user=john",
        },
      });
      const cookies = parseCookiesFast(req);
      expect(cookies.session).toBe("abc123");
      expect(cookies.user).toBe("john");
    });

    it("应该处理带引号的值", () => {
      const req = new Request("http://localhost/test", {
        headers: {
          Cookie: 'token="quoted-value"; name=simple',
        },
      });
      const cookies = parseCookiesFast(req);
      expect(cookies.token).toBe("quoted-value");
      expect(cookies.name).toBe("simple");
    });
  });

  describe("getCookie 功能测试", () => {
    it("应该获取单个 Cookie", () => {
      const req = new Request("http://localhost/test", {
        headers: {
          Cookie: "session=abc123; user=john; token=xyz",
        },
      });
      expect(getCookie(req, "session")).toBe("abc123");
      expect(getCookie(req, "user")).toBe("john");
      expect(getCookie(req, "not-exist")).toBeNull();
    });
  });

  describe("简单输入的解析结果一致性", () => {
    // 基准计时在 benchmarks/micro/parsers.bench.ts 中执行。只比较两种解析器都支持的简单输入。
    const queryRequest = new Request(
      "http://localhost/test?name=john&age=30&city=beijing&active=true",
    );
    const cookieRequest = new Request("http://localhost/test", {
      headers: {
        Cookie: "session=abc123; user=john; token=xyz789; lang=zh-CN; theme=dark",
      },
    });

    it("parseQuery vs parseQueryFast 结果一致", () => {
      const query = { name: "john", age: "30", city: "beijing", active: "true" };
      expect(parseQuery(queryRequest)).toEqual(query);
      expect(parseQueryFast(queryRequest)).toEqual(query);
    });

    it("parseCookies vs parseCookiesFast 结果一致", () => {
      const cookies = {
        session: "abc123",
        user: "john",
        token: "xyz789",
        lang: "zh-CN",
        theme: "dark",
      };
      expect(parseCookies(cookieRequest)).toEqual(cookies);
      expect(parseCookiesFast(cookieRequest)).toEqual(cookies);
    });

    it("getCookie vs parseCookies 单值获取结果一致", () => {
      expect(parseCookies(cookieRequest).token).toBe("xyz789");
      expect(getCookie(cookieRequest, "token")).toBe("xyz789");
    });
  });
});
