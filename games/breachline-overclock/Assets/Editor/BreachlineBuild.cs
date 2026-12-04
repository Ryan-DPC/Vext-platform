using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Breachline.EditorTools
{
    /// <summary>
    /// Build Windows en ligne de commande :
    /// Unity.exe -batchmode -quit -projectPath . -executeMethod Breachline.EditorTools.BreachlineBuild.BuildWindows
    /// </summary>
    public static class BreachlineBuild
    {
        [MenuItem("Breachline/Build Windows")]
        public static void BuildWindows()
        {
            var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
            if (scenes.Length == 0) scenes = new[] { "Assets/Scenes/Arena.unity" };

            var options = new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = "Builds/Windows/Breachline.exe",
                target = BuildTarget.StandaloneWindows64,
                options = BuildOptions.None
            };
            BuildReport report = BuildPipeline.BuildPlayer(options);
            Debug.Log($"[BreachlineBuild] {report.summary.result} ({report.summary.totalSize / (1024 * 1024)} Mo, {report.summary.totalErrors} erreurs)");
            if (Application.isBatchMode)
            {
                EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
            }
        }
    }
}
