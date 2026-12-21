import Foundation

/// Unified 1Password-parity matching & ranking engine (shared/passwords/pwmatch.cases.json).
/// Mirrors server/pwmatch.ts and android/.../vault/Passwords.kt (PwMatch).
/// Uses the full Public Suffix List (ICANN + private suffixes, psl.txt) and curated related-domain groups (related-domains.json).
enum PwMatch {
    enum Behavior: String, Codable {
        case anywhere
        case exact
        case never
    }

    private struct PslData {
        let exact: Set<String>
        let wildcards: Set<String>
        let exceptions: Set<String>
    }

    private struct Endpoint {
        let host: String
        let port: String
        let scheme: String
    }

    private struct RelatedFile: Decodable {
        let groups: [[String]]
    }

    private static let psl: PslData = loadPsl()
    private static let related: [String: Set<String>] = loadRelated()

    private static func resourceURL(name: String, ext: String) -> URL? {
        if let u = Bundle.main.url(forResource: name, withExtension: ext) { return u }
        for b in Bundle.allBundles {
            if let u = b.url(forResource: name, withExtension: ext) { return u }
        }
        return nil
    }

    private static func loadPsl() -> PslData {
        var exact = Set<String>()
        var wildcards = Set<String>()
        var exceptions = Set<String>()
        guard let url = resourceURL(name: "psl", ext: "txt"),
              let raw = try? String(contentsOf: url, encoding: .utf8) else {
            return PslData(exact: exact, wildcards: wildcards, exceptions: exceptions)
        }
        exact.reserveCapacity(10000)
        for line in raw.split(whereSeparator: \.isNewline) {
            let s = line.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if s.isEmpty || s.hasPrefix("//") { continue }
            if s.hasPrefix("!") { exceptions.insert(String(s.dropFirst())) }
            else if s.hasPrefix("*.") { wildcards.insert(String(s.dropFirst(2))) }
            else { exact.insert(s) }
        }
        return PslData(exact: exact, wildcards: wildcards, exceptions: exceptions)
    }

    private static func loadRelated() -> [String: Set<String>] {
        guard let url = resourceURL(name: "related-domains", ext: "json"),
              let data = try? Data(contentsOf: url),
              let parsed = try? JSONDecoder().decode(RelatedFile.self, from: data) else {
            return [:]
        }
        var map: [String: Set<String>] = [:]
        for group in parsed.groups {
            let norm = group.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.filter { !$0.isEmpty }
            let set = Set(norm)
            for d in set {
                map[d, default: []].formUnion(set)
            }
        }
        return map
    }

    static func isLocalHost(_ host: String) -> Bool {
        let h = host.lowercased().trimmingTrailingDot()
        if h.isEmpty { return false }
        if h == "localhost" || h.hasSuffix(".localhost") || h.contains(":") { return true }
        let parts = h.split(separator: ".", omittingEmptySubsequences: false)
        if parts.count == 4 && parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }) {
            return true
        }
        return false
    }

    private static func parseEndpoint(_ input: String) -> Endpoint? {
        let s = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        let lower = s.lowercased()
        if lower.hasPrefix("androidapp://") || lower.hasPrefix("android://") { return nil }
        let hasScheme = s.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) != nil
        guard let comps = URLComponents(string: hasScheme ? s : "https://\(s)"),
              let scheme = comps.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              let rawHost = comps.host else {
            return nil
        }
        let host = rawHost.lowercased().trimmingTrailingDot()
        if host.isEmpty { return nil }
        var port = comps.port.map(String.init) ?? ""
        if (scheme == "https" && port == "443") || (scheme == "http" && port == "80") { port = "" }
        return Endpoint(host: host, port: port, scheme: "\(scheme):")
    }

    static func appPackageOf(_ url: String) -> String? {
        let t = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.lowercased().hasPrefix("androidapp://") else { return nil }
        let rest = String(t.dropFirst(13))
        let pkg = rest.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init)?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
        return pkg.isEmpty ? nil : pkg
    }

    /// Returns the registrable domain (eTLD+1) using the full Public Suffix List (ICANN + private suffixes), or nil.
    static func registrable(_ hostOrUrl: String) -> String? {
        let raw = hostOrUrl.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().trimmingTrailingDot()
        if raw.isEmpty { return nil }
        let host: String
        if raw.contains("://") || raw.contains("/") {
            guard let ep = parseEndpoint(raw) else { return nil }
            host = ep.host
        } else {
            host = raw
        }
        if host.isEmpty || isLocalHost(host) || !host.contains(".") { return nil }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        if labels.contains(where: \.isEmpty) { return nil }

        for i in 0..<labels.count {
            let sub = labels[i...].joined(separator: ".")
            if psl.exceptions.contains(sub) { return sub }
        }

        var suffixLabels = 1
        for i in 0..<labels.count {
            let sub = labels[i...].joined(separator: ".")
            let count = labels.count - i
            if count >= 2 && psl.exact.contains(sub) {
                suffixLabels = max(suffixLabels, count)
                break
            }
            if i + 1 < labels.count {
                let parent = labels[(i + 1)...].joined(separator: ".")
                if psl.wildcards.contains(parent) {
                    suffixLabels = max(suffixLabels, count)
                    break
                }
            }
        }

        if labels.count <= suffixLabels { return nil }
        return labels[(labels.count - suffixLabels - 1)...].joined(separator: ".")
    }

    static func areRelatedDomains(_ domA: String, _ domB: String) -> Bool {
        if domA.isEmpty || domB.isEmpty { return false }
        if domA == domB { return true }
        return related[domA]?.contains(domB) == true
    }

    private static func stripWww(_ h: String) -> String {
        h.hasPrefix("www.") ? String(h.dropFirst(4)) : h
    }

    /// Unified 1Password-parity URL match (3 = exact/www, 2 = subdomain, 1 = same registrable/related, 0 = none).
    static func urlMatch(itemUrl: String, pageUrl: String, behavior: Behavior = .anywhere, allowLocal: Bool = false) -> Int {
        if behavior == .never { return 0 }
        guard let item = parseEndpoint(itemUrl), let page = parseEndpoint(pageUrl) else { return 0 }
        let itemLocal = isLocalHost(item.host)
        let pageLocal = isLocalHost(page.host)
        if itemLocal || pageLocal {
            if !allowLocal { return 0 }
            return (item.host == page.host && item.port == page.port) ? 3 : 0
        }
        if !item.port.isEmpty || !page.port.isEmpty {
            if item.port != page.port { return 0 }
            return item.host == page.host ? 3 : 0
        }
        if behavior == .exact {
            return item.host == page.host ? 3 : 0
        }
        guard let itemReg = registrable(item.host), let pageReg = registrable(page.host) else { return 0 }
        if item.host == page.host || stripWww(item.host) == stripWww(page.host) { return 3 }
        if !item.host.hasPrefix("www.") && page.host.hasSuffix(".\(item.host)") && itemReg == pageReg { return 2 }
        if itemReg == pageReg { return 1 }
        if areRelatedDomains(itemReg, pageReg) { return 1 }
        return 0
    }

    /// Best match score for an item against a page URL/host (and optional Android package for shared tests).
    static func itemScore(urls: [String], hosts: [String], urlRules: [String: String]? = nil, archived: Bool = false, pageUrl: String, appPkg: String? = nil, allowLocal: Bool = true) -> Int {
        if archived { return 0 }
        var best = 0
        if !pageUrl.isEmpty {
            let candidates = urls.isEmpty ? hosts : urls
            for u in candidates {
                let raw = urlRules?[u] ?? "anywhere"
                let behavior = Behavior(rawValue: raw) ?? .anywhere
                let s = urlMatch(itemUrl: u, pageUrl: pageUrl, behavior: behavior, allowLocal: allowLocal)
                if s > best { best = s }
            }
        }
        if let appPkg, !appPkg.isEmpty {
            let want = appPkg.trimmingCharacters(in: .whitespaces).lowercased()
            for u in urls {
                if urlRules?[u] == "never" { continue }
                if appPackageOf(u) == want { best = max(best, 3) }
            }
        }
        return best
    }

    /// The site an item is for, as line 3 of a picker row shows it (server/pwmatch.ts `siteLabel`): the registrable
    /// domain of the first web address, else its host.
    static func siteLabel(_ urls: [String]) -> String {
        for u in urls {
            if let ep = parseEndpoint(u) { return registrable(ep.host) ?? ep.host }
        }
        return ""
    }

    /// The title a picker row shows (server/pwmatch.ts `displayTitle`). A title that is only the item's own address
    /// ("accounts.google.com", imported from Chrome) becomes the site's name ("Google"); any other title stays as typed.
    static func displayTitle(_ title: String, urls: [String]) -> String {
        let t = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let hosts = urls.compactMap { parseEndpoint($0)?.host }
        if !t.isEmpty {
            var norm = t.lowercased()
            if norm.contains("://") { norm = parseEndpoint(norm)?.host ?? norm }
            while let last = norm.last, last == "/" || last == "." { norm.removeLast() }
            norm = stripWww(norm)
            let hostLike = hosts.contains { stripWww($0) == norm || registrable($0) == norm }
            if !hostLike { return t }
        }
        guard let host = hosts.first else { return t }
        guard let reg = registrable(host) else { return host }
        let label = reg.split(separator: ".", omittingEmptySubsequences: false).first.map(String.init) ?? ""
        return label.isEmpty ? host : label.prefix(1).uppercased() + label.dropFirst()
    }

    /// 1Password ranking comparator: score desc → favorite first → lastUsedForSite desc → lastUsedAt desc → title A→Z → username A→Z.
    static func isOrderedBefore(
        scoreA: Int, favA: Bool, siteA: Double, usedA: Double, titleA: String, userA: String,
        scoreB: Int, favB: Bool, siteB: Double, usedB: Double, titleB: String, userB: String
    ) -> Bool {
        if scoreA != scoreB { return scoreA > scoreB }
        if favA != favB { return favA && !favB }
        if siteA != siteB { return siteA > siteB }
        if usedA != usedB { return usedA > usedB }
        let tCmp = titleA.lowercased().compare(titleB.lowercased())
        if tCmp != .orderedSame { return tCmp == .orderedAscending }
        return userA.lowercased() < userB.lowercased()
    }
}

private extension String {
    func trimmingTrailingDot() -> String {
        var s = self
        while s.hasSuffix(".") { s.removeLast() }
        return s
    }
}
