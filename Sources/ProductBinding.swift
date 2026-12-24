import Foundation
import CryptoKit

struct ProductBinding: Codable, Equatable, Sendable {
    let productID, offerID, itemID, article: String
    let mapping, hashes: [String:String]
    enum CodingKeys: String, CodingKey {
        case productID = "product_id", offerID = "1688_id", itemID = "qianfan_id"
        case article = "article_number", mapping = "sku_images", hashes = "sha256"
    }

    static func read(_ dir: URL) throws -> Self? {
        let file = dir.appendingPathComponent("product.json")
        let files = try FileManager.default.contentsOfDirectory(atPath: dir.path)
        guard files.contains("product.json") else { return nil }
        let info = try file.resourceValues(forKeys: [.isSymbolicLinkKey,.isRegularFileKey,.fileSizeKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true, (info.fileSize ?? 0) < 1_000_000,
              let saved = try? JSONDecoder().decode(Self.self, from:Data(contentsOf:file)),
              saved.productID == dir.lastPathComponent,
              saved.itemID.wholeMatch(of: #/[a-f0-9]{24}/#) != nil,
              !saved.mapping.isEmpty, !saved.mapping.keys.contains("") else {
            throw DistributionError.message("product.json 无效或商品目录编号不符，请核对原档案。")
        }
        return saved
    }

    static func articleNumber(_ source:String) -> String? {
        let codes = Set(source.components(separatedBy:.newlines).compactMap { line -> String? in
            guard let match = line.firstMatch(of: #/^\s*货号\s*[:：]\s*(.+)$/#) else { return nil }
            return String(match.1).trimmingCharacters(in:.whitespaces)
        })
        guard codes.count == 1, let code = codes.first, !code.isEmpty else { return nil }
        return code
    }

    static func make(_ dir:URL, source:String, id:String, sku:[String:String], hashes:[String:String]) throws -> Self {
        let offers = Set(source.matches(of: #/https:\/\/detail\.1688\.com\/offer\/([1-9][0-9]{0,19})\.html/#).map { String($0.1) })
        guard offers.count == 1, let offer = offers.first, let code = articleNumber(source) else {
            throw DistributionError.message("请核对 source-specs-001.txt 中唯一的 1688 链接与货号。")
        }
        return Self(productID:dir.lastPathComponent,offerID:offer,itemID:id,article:code,mapping:sku,hashes:hashes)
    }

    func verify(_ next:Self, allowRemap:Bool) throws {
        guard itemID == next.itemID, offerID == next.offerID, article == next.article, productID == next.productID else {
            throw DistributionError.message("档案与已绑定的商品身份不符，停止操作。")
        }
        if allowRemap { return }
        let changes = Set(hashes.keys).union(next.hashes.keys).filter { hashes[$0] != next.hashes[$0] }
        guard changes.isEmpty else {
            throw DistributionError.message("图片已变化，请重新核对并更新绑定：" + changes.sorted().joined(separator:"、"))
        }
        guard mapping == next.mapping else { throw DistributionError.message("规格图与已保存的绑定不一致，请先更新绑定。") }
    }

    func save(_ dir:URL, previous:Self?) throws {
        guard try Self.read(dir) == previous else { throw DistributionError.message("绑定已被其他任务更改，请重读。") }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted,.sortedKeys,.withoutEscapingSlashes]
        let data = try encoder.encode(self)
        try data.write(to:dir.appendingPathComponent("product.json"),options:previous == nil ? .withoutOverwriting : .atomic)
        guard try Self.read(dir) == self else { throw DistributionError.message("绑定写入校验失败。") }
    }
}
