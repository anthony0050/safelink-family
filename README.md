# 守护星 SafeLink Family (Android APK)

中英双语（中文 / English）、紫粉色界面的家庭安全守护应用，支持 **Android 锁屏后台持续 GPS 定位**、**家长双重授权锁定（现场密码 + 远程审批）** 以及 **跨手机实时云端同步**。

---

## 一、如何通过 GitHub 自动生成 APK（无需安装 Android Studio / Node.js）

1. 登录您的 **GitHub** 账号，点击右上角 **`+`** -> **`New repository`**，创建一个新仓库（例如命名为 `safelink-family`）。
2. 将本压缩包解压后的所有文件（包含 `.github` 文件夹、`www` 文件夹、`scripts` 文件夹、`package.json`、`capacitor.config.json`）上传到该仓库中。
   - **重要提示**：如果使用网页上传，请确保 `.github/workflows/build-apk.yml` 文件也成功上传（有时隐藏文件夹需要手动新建文件 `Add file -> Create new file` 并输入路径 `.github/workflows/build-apk.yml` 粘贴内容）。
3. 进入仓库顶部的 **`Actions`** 标签页，您会看到 **`Build SafeLink Family Android APK`** 正在自动运行（约 3~5 分钟，变成绿色勾号即完成）。
4. 点击该次运行记录，滑到页面最下方的 **`Artifacts`** 区域，点击下载 **`SafeLink-Family-APK`**，解压后即可获得 `app-debug.apk` 安装包！

---

## 二、如何配置免费云端同步（让爸爸和女儿的手机跨网络实时同步）

1. 打开 [Firebase 控制台](https://console.firebase.google.com/)，使用 Google 账号登录并点击 **创建项目 (Create a project)**。
2. 在左侧菜单选择 **构建 (Build) -> Realtime Database（实时数据库）** -> 点击 **创建数据库 (Create Database)**，安全规则先选择 **以测试模式启动 (Start in test mode)**。
3. 复制数据库顶部的网址（格式如 `https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app`）。
4. 在爸爸和女儿的手机上打开安装好的 **《守护星 SafeLink》** App：
   - 点击顶部的 **「云端同步设置 / Cloud Sync」**，粘贴该 Firebase 网址，并输入相同的 **6 位家庭连接码**（例如 `LOVE88`）点击保存。
   - 爸爸的手机保持在 **「家长视图 · 守护」**，女儿的手机切换到 **「女儿端 · 报平安」** 并授予 **“始终允许定位 (Allow all the time)”** 权限，即可实现锁屏后台实时守护！
