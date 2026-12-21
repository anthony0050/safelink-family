# 守护星 SafeLink Family v7 (甜美少女语音 + 预留 MJ 自定义音频槽位)

## v7 特性说明
1. **恢复甜美卡通少女声线（默认生效）**：
   - 自动锁定女声语音包并调高甜美音调（中文 `Pitch 1.38` / 英文 `Pitch 1.36`），支持中英双语自动切换。
   - **进入 App 随机播报**：*“爸爸正在守护着你呢”* / *“爸爸永远都是你最坚强的后盾”*（英文对应 *“Daddy is watching over you safely”* / *“Daddy will always be your strongest shield”*）。
   - **到达安全点温柔播报**：*“已经安全到达[地点]啦，已经帮你轻轻告诉爸爸咯”*。
   - **每晚 23:00 后台晚安语音**：*“早点休息哦，晚安，我的宝贝”*。
2. **随时无缝升级为 MJ / 真人音频（零代码改动）**：
   - 工程内已建好 `assets/voices/` 文件夹。日后你有了 MJ 声线或自己的录音文件，只需把文件命名为 `welcome_1.mp3`、`welcome_2.mp3`、`goodnight.mp3` 传进 GitHub 的 `assets/voices/` 文件夹重新打包，App 就会自动优先播放这些真实音频！
3. **完整保留全部安全守护功能**：安全点免打扰静音通知、离开安全点单音轻声 `Beep` + 轻震动、SOS 即刻强铃声警报、实时轨迹绘制与云端同步。

## Hot Update via GitHub Pages (免重装热更新)
1. Repository Settings -> Pages -> Source: select **GitHub Actions**.
2. Push changes to trigger `Deploy www/ to GitHub Pages (Hot Update)` and `Build SafeLink Family Android APK` once.
3. Install the compiled `SafeLink-Family-APK-v7.7-HotUpdate` APK onto both phones.
4. From then on, editing `www/index.html` only triggers GitHub Pages deployment (~15s). Reopen the app on the phone to get the latest UI/logic with no reinstall required.
