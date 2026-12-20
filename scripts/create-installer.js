const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const packageJson = require(path.join(__dirname, "..", "package.json"));

const root = path.resolve(__dirname, "..");
const outputDirectory = path.join(root, "installer");
const appDirectory = path.join(root, "dist", "VR Chat Screen-win32-x64");

async function main() {
  if (!fs.existsSync(appDirectory)) {
    throw new Error(`Packaged app not found: ${appDirectory}`);
  }

  fs.mkdirSync(outputDirectory, { recursive: true });
  const candidates = [process.env.ISCC_PATH, path.join(process.env.LOCALAPPDATA || "", "Programs", "Inno Setup 6", "ISCC.exe"), path.join(process.env["ProgramFiles(x86)"] || "", "Inno Setup 6", "ISCC.exe"), path.join(process.env.ProgramFiles || "", "Inno Setup 6", "ISCC.exe")];
  const compiler = candidates.find((candidate) => candidate && fs.existsSync(candidate)) || "ISCC.exe";
  const result = spawnSync(compiler, [
    `/DAppVersion=${packageJson.version}`,
    `/DAppDirectory=${appDirectory}`,
    `/O${outputDirectory}`,
    path.join(__dirname, "installer.iss")
  ], { stdio: "inherit" });
  if (result.error || result.status !== 0) {
    throw new Error("Inno Setup 6 is required. Install it or set ISCC_PATH to ISCC.exe.");
  }

  console.log(`Created installer in ${outputDirectory}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
