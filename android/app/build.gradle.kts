import javax.inject.Inject

plugins {
    id("com.android.application")
}

android {
    namespace = "dev.animeapp"
    compileSdk = 37

    defaultConfig {
        applicationId = "dev.animeapp"
        minSdk = 29 // Android 10+: saving to Download/ without storage permission
        targetSdk = 37
        versionCode = 4
        versionName = "1.2.0"
    }

    buildTypes {
        release {
            // Smaller, faster code (R8). Rules for libtorrent4j and the JS bridges: proguard-rules.pro.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Signed with the debug key for now, so it installs over the test version.
            // Before publishing anywhere, make a real release key.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    // One APK per kind of phone: each carries only its own copy of the torrent engine
    // (about 15 MB each). Phones from the last years: arm64-v8a. Older phones: armeabi-v7a.
    // The emulator: x86_64.
    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "armeabi-v7a", "x86_64")
            isUniversalApk = false
        }
    }

    androidResources {
        // Android's default pattern skips folders starting with "_", but
        // SvelteKit puts all of ttsu's code in "_app/". Keep everything
        // except the usual junk files.
        ignoreAssetsPattern = "!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.0")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.webkit:webkit:1.18.0")
    // BitTorrent (magnet links in the Player): libtorrent4j (MIT) on libtorrent (BSD-3-Clause).
    // The per-ABI jars carry the native library: phones (arm64, arm) and the emulator (x86_64).
    val libtorrent4j = "2.1.0-39"
    implementation("org.libtorrent4j:libtorrent4j:$libtorrent4j")
    implementation("org.libtorrent4j:libtorrent4j-android-arm64:$libtorrent4j")
    implementation("org.libtorrent4j:libtorrent4j-android-arm:$libtorrent4j")
    implementation("org.libtorrent4j:libtorrent4j-android-x86_64:$libtorrent4j")
}

/**
 * Copies the ttsu web build (../ttsu-reader/apps/web/build) into the app's
 * assets under "ttsu/", so the reader works fully offline.
 * Rebuild ttsu first (pnpm build) whenever its source changes.
 */
abstract class CopyTtsuTask @Inject constructor(
    private val fs: FileSystemOperations
) : DefaultTask() {
    @get:InputDirectory
    abstract val webBuild: DirectoryProperty

    @get:InputFile
    abstract val licenseFile: RegularFileProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        fs.sync {
            from(webBuild) {
                // Service workers are not needed: every file is already inside the app.
                exclude("service-worker.js")
                // Each font is there twice. The CSS lists .woff2 first, which every WebView we
                // support (Android 10+) reads, so the older .woff copies are never loaded (-80 MB).
                exclude("**/*.woff")
            }
            from(licenseFile) { rename { "TTSU_LICENSE.txt" } }
            into(outputDir.dir("ttsu"))
        }
    }
}

val ttsuRoot = rootProject.layout.projectDirectory.dir("../ttsu-reader")

val copyTtsu = tasks.register<CopyTtsuTask>("copyTtsu") {
    webBuild.set(ttsuRoot.dir("apps/web/build"))
    licenseFile.set(ttsuRoot.file("LICENSE"))
}

/**
 * Copies our Yomitan build (../yomitan/builds/yomitan-firefox-android, made with
 * patches/yomitan-animeapp.patch applied) into the app's assets under "yomitan/".
 * Rebuild Yomitan first (node dev/bin/build.js --target firefox-android).
 */
abstract class CopyYomitanTask @Inject constructor(
    private val fs: FileSystemOperations
) : DefaultTask() {
    @get:InputDirectory
    abstract val extBuild: DirectoryProperty

    @get:InputFile
    abstract val licenseFile: RegularFileProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copy() {
        fs.sync {
            from(extBuild) {
                exclude("**/*.map") // debugging aids only
            }
            from(licenseFile) { rename { "YOMITAN_LICENSE.txt" } } // GPL-3.0
            into(outputDir.dir("yomitan"))
        }
    }
}

val yomitanRoot = rootProject.layout.projectDirectory.dir("../yomitan")

val copyYomitan = tasks.register<CopyYomitanTask>("copyYomitan") {
    extBuild.set(yomitanRoot.dir("builds/yomitan-firefox-android"))
    licenseFile.set(yomitanRoot.file("LICENSE"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyTtsu, CopyTtsuTask::outputDir)
        variant.sources.assets?.addGeneratedSourceDirectory(copyYomitan, CopyYomitanTask::outputDir)
    }
}
