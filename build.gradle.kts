import org.gradle.api.GradleException
import org.gradle.api.tasks.Delete
import org.gradle.api.tasks.Exec
import org.gradle.process.ExecOperations
import java.io.ByteArrayOutputStream
import javax.inject.Inject

plugins {
    base
}

abstract class VerifyRuntimeTask : org.gradle.api.DefaultTask() {
    @get:Inject
    abstract val execOps: ExecOperations

    @org.gradle.api.tasks.TaskAction
    fun run() {
        val exe = project.layout.projectDirectory.file("dist-windows/win-unpacked/BitChord.exe").asFile
        if (!exe.exists()) {
            throw GradleException("Packaged BitChord executable not found at ${exe.absolutePath}")
        }
        val stdout = ByteArrayOutputStream()
        val stderr = ByteArrayOutputStream()
        val result = execOps.exec {
            commandLine(exe.absolutePath, "--verify-runtime")
            standardOutput = stdout
            errorOutput = stderr
            isIgnoreExitValue = true
        }
        val outText = stdout.toString("UTF-8")
        val errText = stderr.toString("UTF-8")
        println(outText.trim())
        if (errText.isNotBlank()) {
            System.err.println(errText.trim())
        }
        val hasOk = outText.contains("\"ok\": true") || outText.contains("\"ok\":true")
        val hasBitChord = outText.contains("\"app\": \"BitChord\"") || outText.contains("\"app\":\"BitChord\"")
        if (result.exitValue != 0 || !hasOk || !hasBitChord) {
            throw GradleException("BitChord runtime verification failed (exit=${result.exitValue}).")
        }
    }
}

group = "com.bitchord.desktop"
version = "1.14.0"

val isWindows = System.getProperty("os.name").lowercase().contains("win")
val webDir = layout.projectDirectory.dir("web").asFile
val distWindowsDir = layout.projectDirectory.dir("dist-windows").asFile

fun Exec.configurePnpm(vararg args: String) {
    workingDir = webDir
    environment("COREPACK_ENABLE_DOWNLOAD_PROMPT", "0")
    if (isWindows) {
        commandLine(listOf("cmd", "/c", "corepack", "pnpm") + args)
    } else {
        commandLine(listOf("corepack", "pnpm") + args)
    }
}

val generateIcons by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Generate BitChord desktop icon assets (icon.png, icon.ico, tray.png) from Logo.png."
    inputs.file(layout.projectDirectory.file("Logo.png"))
    inputs.file(layout.projectDirectory.file("web/desktop/scripts/make-icon.ps1"))
    outputs.files(
        layout.projectDirectory.file("web/desktop/build/icon.png"),
        layout.projectDirectory.file("web/desktop/build/icon.ico"),
        layout.projectDirectory.file("web/desktop/build/bitchord-emblem.ico"),
        layout.projectDirectory.file("web/desktop/build/tray.png"),
    )
    commandLine(
        "powershell",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        layout.projectDirectory.file("web/desktop/scripts/make-icon.ps1").asFile.absolutePath,
    )
}

val installWebDeps by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Install pnpm workspace dependencies across app, desktop, shared, and addon bridges."
    inputs.file(layout.projectDirectory.file("web/package.json"))
    inputs.file(layout.projectDirectory.file("web/pnpm-workspace.yaml"))
    inputs.file(layout.projectDirectory.file("web/pnpm-lock.yaml"))
    outputs.dir(layout.projectDirectory.dir("web/node_modules"))
    configurePnpm("install", "--frozen-lockfile=false")
}

val typecheck by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Run TypeScript typecheck across all BitChord workspace packages."
    dependsOn(installWebDeps)
    configurePnpm("-r", "typecheck")
}

val testWeb by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Run Vitest unit tests (Lossless CMAF FLAC Assembler, Addons, 10-Band EQ, Audio Prober, TrackMatcher)."
    dependsOn(installWebDeps)
    configurePnpm("--filter", "@bitchord/app", "test")
}

val buildWeb by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Build production Vite web bundle for BitChord desktop."
    dependsOn(installWebDeps)
    inputs.dir(layout.projectDirectory.dir("web/app/src"))
    inputs.dir(layout.projectDirectory.dir("web/app/public"))
    inputs.dir(layout.projectDirectory.dir("web/shared/src"))
    inputs.dir(layout.projectDirectory.dir("packages/mornye-addon-bridge/src"))
    inputs.dir(layout.projectDirectory.dir("packages/bitchord-addon-bridge/src"))
    inputs.file(layout.projectDirectory.file("web/app/package.json"))
    inputs.file(layout.projectDirectory.file("web/app/vite.config.ts"))
    outputs.dir(layout.projectDirectory.dir("web/app/dist"))
    configurePnpm("--filter", "@bitchord/app", "build")
}

val buildDesktop by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Compile Electron main/preload bundle with BitChord icons and lossless pipeline."
    dependsOn(buildWeb, generateIcons)
    inputs.dir(layout.projectDirectory.dir("web/desktop/src"))
    inputs.dir(layout.projectDirectory.dir("web/shared/src"))
    inputs.dir(layout.projectDirectory.dir("packages/mornye-addon-bridge/src"))
    inputs.dir(layout.projectDirectory.dir("packages/bitchord-addon-bridge/src"))
    inputs.file(layout.projectDirectory.file("web/desktop/package.json"))
    inputs.file(layout.projectDirectory.file("web/desktop/tsup.config.ts"))
    outputs.dir(layout.projectDirectory.dir("web/desktop/dist"))
    configurePnpm("--filter", "@bitchord/desktop", "build")
}

val stopRunningApp by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Stop any running Morbit or BitChord Windows instance before packaging."
    isIgnoreExitValue = true
    commandLine(
        "powershell",
        "-NoProfile",
        "-Command",
        "Get-Process -Name 'Morbit*','BitChord*' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
    )
}

val packageWindows by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Package BitChord Windows x64 Portable .exe and NSIS Installer .exe into dist-windows/."
    dependsOn(buildDesktop, stopRunningApp)
    inputs.dir(layout.projectDirectory.dir("web/app/dist"))
    inputs.dir(layout.projectDirectory.dir("web/desktop/dist"))
    inputs.dir(layout.projectDirectory.dir("web/desktop/build"))
    inputs.file(layout.projectDirectory.file("web/desktop/electron-builder.yml"))
    outputs.dir(distWindowsDir)
    configurePnpm("--filter", "@bitchord/desktop", "exec", "electron-builder", "--win", "portable", "nsis", "--x64")
}

val verifyRuntime by tasks.registering(VerifyRuntimeTask::class) {
    group = "bitchord"
    description = "Launch packaged BitChord.exe --verify-runtime and validate BitChord bridge + UI boot."
    dependsOn(packageWindows)
}

val runDesktop by tasks.registering(Exec::class) {
    group = "bitchord"
    description = "Run BitChord Desktop locally via Electron."
    dependsOn(buildDesktop)
    configurePnpm("--filter", "@bitchord/desktop", "start")
}

tasks.named("check") {
    dependsOn(typecheck, testWeb)
}

tasks.named("assemble") {
    dependsOn(packageWindows)
}

tasks.named("build") {
    dependsOn(tasks.named("check"), verifyRuntime)
}

tasks.named<Delete>("clean") {
    delete(
        layout.projectDirectory.dir("web/app/dist"),
        layout.projectDirectory.dir("web/desktop/dist"),
        distWindowsDir,
    )
}
