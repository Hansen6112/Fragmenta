using System;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>Wording shared by several messages.</summary>
    internal static class Text
    {
        public const string PlayerFalls = "Everything goes dark.";

        /// <summary>"the Gloomhawk", or the name alone when it has its own article.</summary>
        public static string WithThe(string name, bool capitalize = false)
        {
            string text = HasArticle(name) ? name : "the " + name;
            return capitalize ? char.ToUpperInvariant(text[0]) + text.Substring(1) : text;
        }

        /// <summary>"A Gloomhawk", "An Ogre".</summary>
        public static string Articled(string name)
        {
            if (HasArticle(name)) return char.ToUpperInvariant(name[0]) + name.Substring(1);
            return ("aeiouAEIOU".IndexOf(name[0]) >= 0 ? "An " : "A ") + name;
        }

        /// <summary>An item with its tier and bonuses, such as "Utility Boots (Common, +2 Defense)".</summary>
        public static string ItemLine(GameData data, string name)
        {
            if (!data.Items.TryGetValue(name, out Item? item)) return name;
            var parts = item.Bonuses.Select(b => $"+{Shown(data, b)} {data.StatLabels[b.Stat]}");
            return $"{name} ({string.Join(", ", new[] { data.ItemTierNames[item.Tier] }.Concat(parts))})";
        }

        private static double Shown(GameData data, ItemBonus bonus) => bonus.Stat switch
        {
            "atk" or "def" or "health" or "magic" => JsMath.Round(bonus.Amount * data.Player.StatScale),
            _ => bonus.Amount,
        };

        private static bool HasArticle(string name) =>
            name.Contains(",") || new[] { "the ", "a ", "an " }.Any(a => name.StartsWith(a, StringComparison.OrdinalIgnoreCase));
    }
}
