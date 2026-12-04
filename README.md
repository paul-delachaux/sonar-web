# Astro Starter Kit: Basics

```sh
npm create astro@latest -- --template basics
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
│   └── favicon.svg
├── src
│   ├── assets
│   │   └── astro.svg
│   ├── components
│   │   └── Welcome.astro
│   ├── layouts
│   │   └── Layout.astro
│   └── pages
│       └── index.astro
└── package.json
```

To learn more about the folder structure of an Astro project, refer to [our guide on project structure](https://docs.astro.build/en/basics/project-structure/).

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Formulaire de contact

Pour activer les demandes de contact :

1. Exécuter `supabase/site-contact-requests.sql` dans le SQL Editor de Supabase. Il crée la table privée, le bucket de pièces jointes et la fonction de limitation des envois.
2. Les e-mails sont envoyés manuellement depuis la messagerie de l’administrateur via un bouton `mailto`. La note interne est facultative; une demande traitée peut être remise en attente dans l’admin.
3. Configurer `CRON_SECRET` dans Vercel avec une valeur aléatoire longue. Le cron défini dans `vercel.json` s’exécute le premier jour du mois à 03:00 UTC et supprime les demandes acceptées/refusées depuis au moins 30 jours, leurs pièces jointes et les dépôts temporaires abandonnés.
