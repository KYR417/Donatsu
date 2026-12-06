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
        versionCode = 1
        versionName = "0.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyTtsu, CopyTtsuTask::outputDir)
    }
}
