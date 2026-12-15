//! FORMA-386: Rust emitted by `@getforma/compiler`'s `pagePropsRust` compiles with
//! the real `#[derive(PageProps)]` and binds to the TypeScript schema it came from.
//!
//! Each `fixtures/generated-props/<case>.rs` is the emitter's golden output and
//! `<case>.schema.json` the schema `readPageProps` read for it; the compiler suite
//! (packages/compiler/tests/props-rust.test.ts) pins both to the current emitter
//! and template sources. Compiling the `.rs` proves the derive accepts every
//! emitted type, name, raw identifier and rename; `compare_schema` against the
//! schema proves every TypeScript field binds with no BIND error and no
//! extra-field warning.
// Generated structs are `pub` for an application's own module; here they sit in
// private test modules, which the workspace's `unreachable_pub` lint would flag.
#![allow(unreachable_pub)]
use forma_ir::{
    format::*,
    parser::test_helpers::{build_ir_sections, build_string_table},
    props::compare_schema,
    IrModule, PageProps,
};
use serde_json::Value;

mod minimal_home {
    include!("fixtures/generated-props/minimal-home.rs");
}
mod minimal_home_u32 {
    include!("fixtures/generated-props/minimal-home-u32.rs");
}
mod minimal_about {
    include!("fixtures/generated-props/minimal-about.rs");
}
mod native_router_shell {
    include!("fixtures/generated-props/native-router-shell.rs");
}
mod native_router_home {
    include!("fixtures/generated-props/native-router-home.rs");
}
mod native_router_about {
    include!("fixtures/generated-props/native-router-about.rs");
}
mod dashboard_overview {
    include!("fixtures/generated-props/dashboard-overview.rs");
}
mod coverage {
    include!("fixtures/generated-props/coverage.rs");
}

/// Encode the compiler's JSON `PropsSchema` as FMIR bytes, independently of the derive.
fn module(schema_json: &str) -> IrModule {
    let objects: Vec<Vec<Value>> = serde_json::from_str(schema_json).expect("schema JSON");
    let mut strings: Vec<String> = Vec::new();
    fn intern(strings: &mut Vec<String>, text: &str) -> u32 {
        if let Some(index) = strings.iter().position(|s| s == text) {
            return index as u32;
        }
        strings.push(text.into());
        (strings.len() - 1) as u32
    }
    fn ty(bytes: &mut Vec<u8>, strings: &mut Vec<String>, kind: &Value) {
        match kind["kind"].as_str().expect("kind") {
            "boolean" => bytes.push(SCHEMA_BOOLEAN),
            "string" => bytes.push(SCHEMA_STRING),
            "number" => bytes.push(SCHEMA_NUMBER),
            "date" => bytes.push(SCHEMA_DATE),
            "object" => {
                bytes.push(SCHEMA_OBJECT);
                bytes.extend((kind["object"].as_u64().unwrap() as u16).to_le_bytes());
            }
            "array" => {
                bytes.push(SCHEMA_ARRAY);
                ty(bytes, strings, &kind["element"]);
            }
            "optional" => {
                bytes.push(SCHEMA_OPTIONAL);
                ty(bytes, strings, &kind["inner"]);
            }
            "enum" => {
                let variants = kind["variants"].as_array().unwrap();
                bytes.push(SCHEMA_ENUM);
                bytes.extend((variants.len() as u16).to_le_bytes());
                for variant in variants {
                    bytes.extend(intern(strings, variant.as_str().unwrap()).to_le_bytes());
                }
            }
            other => panic!("unknown schema kind {other}"),
        }
    }
    let mut schema = (objects.len() as u16).to_le_bytes().to_vec();
    for fields in &objects {
        schema.extend((fields.len() as u16).to_le_bytes());
        for field in fields {
            schema.extend(intern(&mut strings, field["name"].as_str().unwrap()).to_le_bytes());
            schema.extend(intern(&mut strings, field["file"].as_str().unwrap()).to_le_bytes());
            schema.extend((field["line"].as_u64().unwrap() as u32).to_le_bytes());
            schema.extend((field["column"].as_u64().unwrap() as u32).to_le_bytes());
            ty(&mut schema, &mut strings, &field["type"]);
        }
    }
    let strings: Vec<&str> = strings.iter().map(String::as_str).collect();
    let bytes = build_ir_sections(&[
        (SECTION_BYTECODE, 1, &[]),
        (SECTION_STRINGS, 1, &build_string_table(&strings)),
        (SECTION_SLOTS, 1, &[0, 0]),
        (SECTION_ISLANDS, 1, &[0, 0]),
        (SECTION_PROPS_SCHEMA, 1, &schema),
    ]);
    IrModule::parse(&bytes).expect("valid declared schema from the compiler golden")
}

fn binds_cleanly<P: PageProps>(case: &str, schema_json: &str) {
    let rust = P::rust_type().unwrap_or_else(|e| panic!("{case}: derive schema {e:?}"));
    match compare_schema(&module(schema_json), &rust, case) {
        Ok(warnings) => assert!(warnings.is_empty(), "{case}: {warnings:?}"),
        Err(errors) => panic!("{case}: {errors:?}"),
    }
}

macro_rules! fixture {
    ($name:literal) => {
        include_str!(concat!("fixtures/generated-props/", $name, ".schema.json"))
    };
}

#[test]
fn generated_template_props_compile_and_bind_to_their_typescript_schemas() {
    binds_cleanly::<minimal_home::HomeProps>("minimal-home", fixture!("minimal-home"));
    binds_cleanly::<minimal_home_u32::HomeProps>("minimal-home-u32", fixture!("minimal-home-u32"));
    binds_cleanly::<minimal_about::AboutProps>("minimal-about", fixture!("minimal-about"));
    binds_cleanly::<native_router_shell::CountProps>(
        "native-router-shell",
        fixture!("native-router-shell"),
    );
    binds_cleanly::<native_router_home::CountProps>(
        "native-router-home",
        fixture!("native-router-home"),
    );
    binds_cleanly::<native_router_about::AboutProps>(
        "native-router-about",
        fixture!("native-router-about"),
    );
    binds_cleanly::<dashboard_overview::OverviewProps>(
        "dashboard-overview",
        fixture!("dashboard-overview"),
    );
}

#[test]
fn generated_keywords_renames_nesting_and_overrides_bind_to_their_typescript_schema() {
    binds_cleanly::<coverage::CoverageProps>("coverage", fixture!("coverage"));
}

#[test]
fn a_mismatched_schema_is_still_refused_so_the_binding_proof_can_fail() {
    // Negative control: the coverage struct against the minimal-home schema
    // must fail, proving `binds_cleanly` is not vacuous.
    let rust = coverage::CoverageProps::rust_type().unwrap();
    let errors = compare_schema(&module(fixture!("minimal-home")), &rust, "control")
        .expect_err("count is absent from CoverageProps");
    assert_eq!(errors[0].code(), "BIND-101");
    // And a generated Option for a required TypeScript field is refused (BIND-103).
    let required =
        r#"[[{"name":"maybe","file":"p.ts","line":1,"column":1,"type":{"kind":"string"}}]]"#;
    #[derive(PageProps)]
    #[allow(dead_code)]
    struct Optional {
        maybe: Option<String>,
    }
    let errors = compare_schema(
        &module(required),
        &Optional::rust_type().unwrap(),
        "control",
    )
    .expect_err("Option cannot back a required field");
    assert_eq!(errors[0].code(), "BIND-103");
}
