// Rust sources shaped like the 3.2.0 templates' src/main.rs
// (minimal/src/main.rs:19-24,62-94,109-110), comments and bodies trimmed.

export const MINIMAL_MAIN_RS = `use forma_ir::PageProps;

#[derive(Embed)]
#[folder = "admin/dist/"]
struct Assets;

#[derive(PageProps)]
struct HomeProps {
    count: u32,
}
#[derive(PageProps)]
struct AboutProps {}

#[tokio::main]
async fn main() {
    let home_page = match manifest.route("/").map(|route| route.mode) {
        Some(RouteMode::Ssr) => Some(pages.bind::<HomeProps>("home").unwrap_or_else(|errors| {
            std::process::exit(1);
        })),
        Some(RouteMode::Browser) => None,
        None => std::process::exit(1),
    };
    let about_page = match manifest.route("/about").map(|route| route.mode) {
        Some(RouteMode::Ssr) => Some(pages.bind::<AboutProps>("about").unwrap_or_else(|errors| {
            std::process::exit(1);
        })),
        Some(RouteMode::Browser) => None,
        None => std::process::exit(1),
    };
    let app = Router::new()
        .route("/", get(home))
        .route("/about", get(about))
        .route("/favicon.ico", get(favicon))
        .route("/sw.js", get(sw::serve_sw::<Assets>))
        .route("/_assets/{*filename}", get(assets::serve_asset::<Assets>))
        .with_state(state);
}
`;
