import XCTest
@testable import Dreamshift

/// Verifies iOS PwMatch matches shared/passwords/pwmatch.cases.json (1:1 with server and Android).
final class PwMatchTests: XCTestCase {
    private struct Cases: Decodable {
        struct RegCase: Decodable { let host: String; let want: String? }
        struct UrlCase: Decodable { let name: String; let item: String; let page: String; let behavior: String?; let allowLocal: Bool?; let want: Int }
        struct RankItem: Decodable {
            let id: String
            let title: String
            let username: String?
            let urls: [String]
            let urlRules: [String: String]?
            let favorite: Bool?
            let lastUsedAt: Double?
            let lastUsedForSite: Double?
            let archived: Bool?
        }
        struct RankCase: Decodable { let name: String; let page: String; let appPkg: String?; let items: [RankItem]; let want: [String] }
        struct DisplayCase: Decodable { let title: String; let urls: [String]; let want: String; let site: String }
        let registrable: [RegCase]
        let urlMatch: [UrlCase]
        let rank: [RankCase]
        let displayTitle: [DisplayCase]
    }

    private func loadCases() throws -> Cases {
        let bundle = Bundle(for: Self.self)
        let url = try XCTUnwrap(bundle.url(forResource: "pwmatch.cases", withExtension: "json"), "missing pwmatch.cases.json")
        return try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
    }

    func testRegistrableCases() throws {
        let cases = try loadCases()
        for c in cases.registrable {
            XCTAssertEqual(PwMatch.registrable(c.host), c.want, "registrable(\(c.host))")
        }
    }

    func testUrlMatchCases() throws {
        let cases = try loadCases()
        for c in cases.urlMatch {
            let behavior = c.behavior.flatMap(PwMatch.Behavior.init(rawValue:)) ?? .anywhere
            let got = PwMatch.urlMatch(itemUrl: c.item, pageUrl: c.page, behavior: behavior, allowLocal: c.allowLocal ?? false)
            XCTAssertEqual(got, c.want, "\(c.name): urlMatch(\(c.item), \(c.page))")
        }
    }

    func testRankCases() throws {
        let cases = try loadCases()
        for c in cases.rank {
            let scored: [(item: Cases.RankItem, score: Int)] = c.items.compactMap { it in
                let s = PwMatch.itemScore(urls: it.urls, hosts: [], urlRules: it.urlRules, archived: it.archived ?? false, pageUrl: c.page, appPkg: c.appPkg, allowLocal: false)
                return s > 0 ? (it, s) : nil
            }
            let sorted = scored.sorted { a, b in
                PwMatch.isOrderedBefore(
                    scoreA: a.score, favA: a.item.favorite ?? false, siteA: a.item.lastUsedForSite ?? 0, usedA: a.item.lastUsedAt ?? 0, titleA: a.item.title, userA: a.item.username ?? "",
                    scoreB: b.score, favB: b.item.favorite ?? false, siteB: b.item.lastUsedForSite ?? 0, usedB: b.item.lastUsedAt ?? 0, titleB: b.item.title, userB: b.item.username ?? ""
                )
            }
            XCTAssertEqual(sorted.map(\.item.id), c.want, c.name)
        }
    }

    /// A picker row's line 1 and line 3 (server/pwmatch.ts displayTitle / siteLabel, the same cases).
    func testDisplayTitleAndSiteLabelCases() throws {
        let cases = try loadCases()
        XCTAssertGreaterThan(cases.displayTitle.count, 10)
        for c in cases.displayTitle {
            XCTAssertEqual(PwMatch.displayTitle(c.title, urls: c.urls), c.want, "displayTitle(\(c.title), \(c.urls))")
            XCTAssertEqual(PwMatch.siteLabel(c.urls), c.site, "siteLabel(\(c.urls))")
        }
    }
}
