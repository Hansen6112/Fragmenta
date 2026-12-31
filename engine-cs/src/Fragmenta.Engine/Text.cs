using System;
using System.Linq;

namespace Fragmenta.Engine
{
    /// <summary>Wording shared by several messages.</summary>
    internal static class Text
    {
        public const string PlayerFalls = "Everything goes dark.";

        public const string PlayerDown = "The hit takes everything out of you — you go down hard, the world swimming, and there's nothing left in you to answer it with. Your allies close ranks and keep fighting; whatever happens next isn't yours to decide.";

        public const string InjuriesKill = "This fall isn't like the others. Everything you've already survived catches up with you at once, and this time your own body is what gives out — not the fight.";

        /// <summary>"the Gloomhawk", or the name alone when it has its own article.</summary>
        public static string WithThe(string name, bool capitalize = false)
        {
            string text = HasArticle(name) ? name : "the " + name;
            return capitalize ? char.ToUpperInvariant(text[0]) + text.Substring(1) : text;
        }

        /// <summary>Puts an enemy's name into a line from the game's data.</summary>
        public static string About(string line, Enemy enemy) =>
            line.Replace("The {target}", WithThe(enemy.Template.Name, capitalize: true)).Replace("the {target}", WithThe(enemy.Template.Name));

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
