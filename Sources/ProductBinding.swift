import Foundation
import CryptoKit

struct ProductBinding: Codable, Equatable, Sendable {
    let productID, offerID, itemID, article: String
    let supplierArticle: String?
    let mapping, hashes: [String:String]
    let skippedSpecs: [String]
    enum CodingKeys: String, CodingKey {
        case productID = "product_id", offerID = "1688_id", itemID = "qianfan_id"
        case supplierArticle = "supplier_article", skippedSpecs = "skipped_specs"
        case article = "article_number", mapping = "sku_images", hashes = "sha256"
    }

    static func validSpecs(_ mapping:[String:String], skipping:[String]) -> Bool {
        let names = Array(mapping.keys) + skipping
        return !mapping.isEmpty && Set(names).count == names.count && names.allSatisfy {
            !$0.isEmpty && $0 == $0.trimmingCharacters(in:.whitespacesAndNewlines)
                && $0.rangeOfCharacter(from:.controlCharacters) == nil
        }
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
              saved.offerID.wholeMatch(of: #/[1-9][0-9]{0,19}/#) != nil,
              saved.supplierArticle == nil || (saved.article == "A#" + saved.offerID && saved.supplierArticle != saved.article && saved.supplierArticle != ""),
              validSpecs(saved.mapping,skipping:saved.skippedSpecs) else {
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

    static func offerNumber(_ source:String) throws -> String {
        let lines = source.components(separatedBy:.newlines).filter { $0.contains("1688.com/offer/") }
        guard lines.count == 1, let match = lines[0].trimmingCharacters(in:.whitespaces)
            .wholeMatch(of: #/https:\/\/detail\.1688\.com\/offer\/([1-9][0-9]{0,19})\.html/#) else {
            throw DistributionError.message("请核对 source-specs-001.txt 中唯一的标准 1688 链接。")
        }
        return String(match.1)
    }

    static func make(_ dir:URL, source:String, id:String, sku:[String:String], hashes:[String:String],
                     skippedSpecs:[String], platformArticle:String? = nil) throws -> Self {
        guard validSpecs(sku,skipping:skippedSpecs) else {
            throw DistributionError.message("请保留至少一张规格图，规格名不能重复或同时跳过。")
        }
        let offer = try offerNumber(source)
        guard let code = articleNumber(source) else {
            throw DistributionError.message("请核对 source-specs-001.txt 中唯一的货号。")
        }
        let actual = platformArticle ?? code
        guard actual == code || actual == "A#" + offer else {
            throw DistributionError.message("千帆货号与来源商品身份不符。")
        }
        return Self(productID:dir.lastPathComponent,offerID:offer,itemID:id,article:actual,
                    supplierArticle:actual == code ? nil : code,mapping:sku,hashes:hashes,skippedSpecs:skippedSpecs)
    }

    func verify(_ next:Self, allowRemap:Bool) throws {
        guard itemID == next.itemID, offerID == next.offerID, article == next.article, supplierArticle == next.supplierArticle, productID == next.productID else {
            throw DistributionError.message("档案与已绑定的商品身份不符，停止操作。")
        }
        if allowRemap { return }
        let changes = Set(hashes.keys).union(next.hashes.keys).filter { hashes[$0] != next.hashes[$0] }
        guard changes.isEmpty else {
            throw DistributionError.message("图片已变化，请重新核对并更新绑定：" + changes.sorted().joined(separator:"、"))
        }
        guard mapping == next.mapping, skippedSpecs == next.skippedSpecs else { throw DistributionError.message("规格图与已保存的绑定不一致，请先更新绑定。") }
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

extension ProductBinding {
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy:CodingKeys.self)
        productID = try fields.decode(String.self,forKey:.productID)
        offerID = try fields.decode(String.self,forKey:.offerID)
        itemID = try fields.decode(String.self,forKey:.itemID)
        article = try fields.decode(String.self,forKey:.article)
        supplierArticle = try fields.decodeIfPresent(String.self,forKey:.supplierArticle)
        mapping = try fields.decode([String:String].self,forKey:.mapping)
        hashes = try fields.decode([String:String].self,forKey:.hashes)
        // Legacy bindings omit this field. An explicit null is malformed.
        skippedSpecs = fields.contains(.skippedSpecs) ? try fields.decode([String].self,forKey:.skippedSpecs) : []
    }
}
