# 自媒体运营

独立 macOS 工具。个人资料、设置及已链接的文件沿用本机路径。

构建需配置 `STUDIO_TIME_ZONE_SIGNING_SHA1` 为代码签名证书的 SHA-1 指纹。签名身份位于专用钥匙串时，可同时通过 `STUDIO_TIME_ZONE_SIGNING_KEYCHAIN` 指定钥匙串路径。运行 `./build.sh` 生成 ZIP，或运行 `./build.sh OUTPUT_DIR --trial BETA_NUMBER` 生成独立试用包。

本机试用可用自签名身份，面向其他 Mac 分发时使用 Developer ID Application 签名并办理公证。升级同一应用时复用原签名证书，因为应用与时区助手会双向校验签名。时区切换需要在应用中点「启用一键切换」，并按 macOS 提示完成首次授权。升级后应从应用实际往返切换北京时间与纽约时间，并恢复测试前的时区。
