import XCTest
@testable import Dreamshift

/// The connector catalog on the phone (ConnectorCatalog.swift): the answer of GET /api/connectors/catalog and of
/// POST /api/connectors/connect, and the page's rules (groups, outside sources, chips, the query).
final class ConnectorCatalogTests: XCTestCase {
    private let answer = #"""
    {"total": 20418,
     "facets": {"source": {"dreamshift": 9, "team": 3, "vendor": 11258, "community": 8517, "proxy": 225, "verified": 4},
                "kind": {"oauth": 15210, "key": 3100, "none": 900, "oauth-app": 40, "cimd": 3, "account": 3},
                "category": {"code": 1240}},
     "featured": [{"id": "linear", "name": "linear", "title": "Linear", "about": "Issues", "publisher": {"name": "Linear", "domain": "linear.app"},
                   "icon": "/connectors/linear.svg", "category": "tasks", "source": "dreamshift", "trust": null,
                   "auth": {"kind": "oauth", "keys": []}, "vars": [], "accounts": false, "tools": 23, "connected": ["linear"], "featured": 1}],
     "entries": [
       {"id": "linear", "name": "linear", "title": "Linear", "about": "Issues", "publisher": {"name": "Linear"}, "icon": null, "category": "tasks",
        "source": "dreamshift", "trust": null, "auth": {"kind": "oauth", "keys": []}, "vars": [], "accounts": false, "tools": null, "connected": ["linear"]},
       {"id": "com.example.maps/maps", "name": "maps", "title": "Maps", "about": "", "publisher": null, "icon": "/connector-icons/ab12.png", "category": "data",
        "source": "registry", "trust": "vendor", "auth": {"kind": "key", "keys": [{"name": "MAPS_KEY", "label": "API key", "help": "Keys page", "url": "https://maps.example.com/keys"}]},
        "vars": [{"name": "REGION", "label": "Region", "required": true, "default": "eu"}], "accounts": true, "tools": 7, "connected": [], "registryName": "com.example.maps/maps"},
       {"id": "io.github.someone/notes", "name": "notes", "title": "", "source": "registry", "trust": "community", "auth": {"kind": "oauth"}, "connected": []}
     ],
     "next": "50", "indexing": true}
    """#

    func testDecodesTheCatalogAnswer() throws {
        let a = try JSONDecoder().decode(CatalogAnswer.self, from: Data(answer.utf8))
        XCTAssertEqual(a.total, 20418)
        XCTAssertEqual(a.facets.source["vendor"], 11258)
        XCTAssertEqual(a.facets.kind["oauth-app"], 40)
        XCTAssertEqual(a.next, "50")
        XCTAssertTrue(a.indexing)
        XCTAssertNil(a.warning)
        XCTAssertEqual(a.featured.first?.featured, 1)
        XCTAssertEqual(a.entries.count, 3)
        let maps = a.entries[1]
        XCTAssertEqual(maps.facet, "vendor")
        XCTAssertEqual(maps.auth.keys.first?.name, "MAPS_KEY")
        XCTAssertEqual(maps.vars.first?.default, "eu")
        XCTAssertTrue(maps.accounts)
        XCTAssertEqual(maps.tools, 7)
        XCTAssertNil(maps.publisher)
        // Missing fields take their defaults; an empty title shows the id.
        let notes = a.entries[2]
        XCTAssertEqual(notes.title, "io.github.someone/notes")
        XCTAssertEqual(notes.category, "other")
        XCTAssertEqual(notes.auth.keys, [])
        XCTAssertEqual(notes.facet, "community")
        XCTAssertTrue(a.entries[0].isConnected)
    }

    func testDecodesConnectAnswers() throws {
        let done = try JSONDecoder().decode(ConnectResult.self, from: Data(#"{"name":"linear","next":"signin","url":"https://linear.app/oauth","callbackScheme":"taskdesk"}"#.utf8))
        XCTAssertEqual(done.next, "signin")
        XCTAssertEqual(done.callbackScheme, "taskdesk")
        let missing = try JSONDecoder().decode(ConnectMissing.self, from: Data(#"{"error":"maps needs MAPS_KEY.","plan":{"name":"maps","kind":"key","keys":["MAPS_KEY"],"vars":[],"missing":{"keys":["MAPS_KEY"],"vars":[]}},"missing":{"keys":["MAPS_KEY"],"vars":[]}}"#.utf8))
        XCTAssertEqual(missing.missing?.keys, ["MAPS_KEY"])
        XCTAssertNil(missing.missing?.clientId)
        XCTAssertEqual(missing.plan?.kind, "key")
        // A pasted address that needs a key: the form asks for exactly that key.
        let e = CatalogRules.pasted("https://mcp.example.com/mcp", missing)
        XCTAssertEqual(e.facet, "url")
        XCTAssertEqual(e.title, "mcp.example.com")
        XCTAssertEqual(e.auth.keys.map(\.name), ["MAPS_KEY"])
    }

    func testGroupsKeepOutsideSourcesApart() throws {
        let a = try JSONDecoder().decode(CatalogAnswer.self, from: Data(answer.utf8))
        let groups = CatalogRules.grouped(a.entries)
        XCTAssertEqual(groups.map(\.group), [.connected, .trusted, .outside])
        XCTAssertEqual(groups.map { $0.entries.map(\.name) }, [["linear"], ["maps"], ["notes"]])
        XCTAssertEqual(CatalogRules.groupTitle(.outside), "Outside sources")
        // "Show N more": the outside sources' counts, or only the picked ones.
        XCTAssertEqual(CatalogRules.outsideSources(a.facets.source, picked: []), ["community", "proxy"])
        XCTAssertEqual(CatalogRules.outsideCount(a.facets.source, picked: []), 8742)
        XCTAssertEqual(CatalogRules.outsideCount(a.facets.source, picked: ["dreamshift"]), 0)
        XCTAssertEqual(CatalogRules.outsideCount(a.facets.source, picked: ["proxy", "team"]), 225)
    }

    func testChipsComeFromTheFacets() {
        let chips = CatalogRules.chips(["vendor": 2, "dreamshift": 1, "newsource": 5, "team": 0], order: CatalogRules.sources, picked: ["team"])
        // Known ones in their order (a picked one stays with 0), then any new source the server counts.
        XCTAssertEqual(chips.map(\.value), ["dreamshift", "team", "vendor", "newsource"])
        XCTAssertEqual(CatalogRules.sourceLabel("newsource"), "Newsource")
        XCTAssertEqual(CatalogRules.sourceLabel("vendor"), "From the publisher")
        XCTAssertEqual(CatalogRules.facet(source: "registry", trust: "verified"), "verified")
        XCTAssertEqual(CatalogRules.facet(source: "team", trust: nil), "team")
    }

    func testQuery() {
        XCTAssertEqual(CatalogRules.query(q: "", source: [], kind: [], category: [], cursor: nil), "/api/connectors/catalog")
        XCTAssertEqual(CatalogRules.query(q: " c++ db ", source: ["vendor", "dreamshift"], kind: ["key"], category: [], cursor: "50"),
                       "/api/connectors/catalog?q=c%2B%2B%20db&source=dreamshift,vendor&kind=key&cursor=50")
    }

    func testLevelAndHelpLink() throws {
        let a = try JSONDecoder().decode(CatalogAnswer.self, from: Data(answer.utf8))
        XCTAssertEqual(CatalogRules.defaultLevel(a.entries[2], asksYou: true), "approval")
        XCTAssertEqual(CatalogRules.defaultLevel(a.entries[2], asksYou: false), "free")
        XCTAssertEqual(CatalogRules.defaultLevel(a.entries[1], asksYou: true), "free")
        XCTAssertNotNil(CatalogRules.helpLink("https://maps.example.com/keys"))
        XCTAssertNil(CatalogRules.helpLink("javascript:alert(1)"))
        XCTAssertTrue(ConnectorIcons.allowed("/connectors/linear.svg"))
        XCTAssertTrue(ConnectorIcons.allowed("/connector-icons/ab12.png"))
        XCTAssertFalse(ConnectorIcons.allowed("https://evil.example.com/x.svg"))
        XCTAssertFalse(ConnectorIcons.allowed("/connectors/../secret"))
    }
}
