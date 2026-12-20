plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.samuiyoru.ghostledger"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.samuiyoru.ghostledger"
        minSdk = 26
        targetSdk = 34
        versionCode = 11
        versionName = "9.2.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        // Stable deterministic release signing from env (CI/local keystore) with fallback to debug signing
        create("release") {
            val ksPath = System.getenv("GHOST_KEYSTORE_PATH")
            if (!ksPath.isNullOrBlank() && file(ksPath).exists()) {
                storeFile = file(ksPath)
                storePassword = System.getenv("GHOST_KEYSTORE_PASS") ?: "ghostledger"
                keyAlias = System.getenv("GHOST_KEY_ALIAS") ?: "ghostledger"
                keyPassword = System.getenv("GHOST_KEY_PASS") ?: "ghostledger"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            val ksPath = System.getenv("GHOST_KEYSTORE_PATH")
            signingConfig = if (!ksPath.isNullOrBlank() && file(ksPath).exists()) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ""
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

// Automatically mirror the single-source-of-truth PWA files into Android APK assets before every build!
val syncWebAssets by tasks.registering(Copy::class) {
    val repoRoot = rootProject.projectDir.parentFile
    val targetDir = file("src/main/assets/www")
    doFirst {
        targetDir.deleteRecursively()
        targetDir.mkdirs()
    }
    from(repoRoot) {
        include(
            "index.html",
            "styles.css",
            "app.js",
            "manifest.webmanifest",
            "icon-192.png",
            "icon-512.png",
            "apple-touch-icon.png",
            "vendor/**"
        )
    }
    into(targetDir)
}

tasks.named("preBuild") {
    dependsOn(syncWebAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
