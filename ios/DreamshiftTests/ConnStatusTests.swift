import XCTest
@testable import Dreamshift

/// The connection capsule's rule: every case of web/connstatus.cases.json (web/connstatus.test.ts and Android's
/// ConnStatusTest run the same).
final class ConnStatusTests: XCTestCase {
    struct File: Decodable {
        var reconnectingAfterMs: Double
        var backMs: Double
        var cases: [Case]
        var retryDelay: [Delay]
    }
    struct Case: Decodable {
        var name: String
        var input: In
        var want: Want
        enum CodingKeys: String, CodingKey { case name, input = "in", want }
    }
    struct In: Decodable {
        var path: Bool?
        var offline: Bool
        var connectingSince: Double?
        var calm: String?
        var server: Bool
        var nextTryAt: Double?
        var recoveredAt: Double?
        var now: Double
    }
    struct Want: Decodable {
        var kind: String
        var text: String
        var short: String
        var tone: String
        var spinner: Bool
        var retry: Bool
        var seconds: Int?
    }
    struct Delay: Decodable { var failures: Int; var ms: Double }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: ConnStatusTests.self).url(forResource: "connstatus.cases", withExtension: "json"))
        let file = try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
        XCTAssertEqual(file.reconnectingAfterMs, ConnStatus.reconnectingAfterMs)
        XCTAssertEqual(file.backMs, ConnStatus.backMs)
        XCTAssertGreaterThan(file.cases.count, 10)
        for c in file.cases {
            let i = c.input
            let s = ConnStatus.of(ConnStatus.Input(path: i.path, offline: i.offline, connectingSince: i.connectingSince, calm: i.calm,
                                                    server: i.server, nextTryAt: i.nextTryAt, recoveredAt: i.recoveredAt, now: i.now))
            XCTAssertEqual(s.kind.rawValue, c.want.kind, c.name)
            XCTAssertEqual(s.text, c.want.text, c.name)
            XCTAssertEqual(s.short, c.want.short, c.name)
            XCTAssertEqual(s.tone.rawValue, c.want.tone, c.name)
            XCTAssertEqual(s.spinner, c.want.spinner, c.name)
            XCTAssertEqual(s.retry, c.want.retry, c.name)
            XCTAssertEqual(s.seconds, c.want.seconds, c.name)
        }
        for d in file.retryDelay { XCTAssertEqual(ConnStatus.retryDelay(d.failures), d.ms, "\(d.failures)") }
    }
}
